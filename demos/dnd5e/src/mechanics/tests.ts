import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import {
  SESSION_FORMAT_VERSION,
  type SessionEvent,
  type SessionHeader,
  SessionId,
  SessionLogOffset,
  type SessionSeq,
} from '@deepseek-ai/dsh-session';
import { Session } from '@deepseek-ai/dsh-session-store';
import { VirtualismAssetsService, VirtualismDbService } from '@virtualism/assets';
import {
  evaluateWhen,
  extractCasSha256,
  foldLayerStack,
  isProjectLocalLayer,
  isSharedLibraryLayer,
  isTopLevelProject,
  type JsonObject,
  linearizeLayerIncludes,
  mergeWorldState,
  projectPublicStateView,
  readCastCapability,
  readOpeningsCapability,
} from '@virtualism/shared';
import {
  createSeededDiceRoller,
  type MechanicExecutionContext,
  VirtualismMechanicsRegistry,
} from '@virtualism/state-mechanics';
import { describe, expect, it } from 'vitest';
import * as dnd5ePlugin from '../index.ts';
import {
  buildDnd5eDemoArchiveBytes,
  DND_ABILITY_CHECK_MECHANIC_ID,
  DND_ATTACK_ROLL_MECHANIC_ID,
  DND5E_CAMPAIGN_RECIPE_ID,
  DND5E_PALADIN_LAYER_ID,
  DND5E_RULES_LAYER_ID,
  DND5E_SERAPHINA_ID,
  DND5E_SERAPHINA_LAYER_ID,
  DND5E_WIZARD_LAYER_ID,
  DND5E_WORLD_LAYER_ID,
  ensureDnd5eDemoSeeded,
} from '../index.ts';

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

describe('@virtualism/demo-dnd5e host mechanics & campaign pack', () => {
  it('registers dnd_ability_check and dnd_attack_roll reversibly via Cordis plugin and resolves checks & attacks deterministically', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vt-demo-dnd5e-mech-'));
    const ctx = new Context();
    try {
      const db = new VirtualismDbService(ctx, { dbPath: join(dir, 'dnd.sqlite') });
      new VirtualismAssetsService(ctx, { db, rootDir: dir });
      await ctx.plugin(VirtualismMechanicsRegistry).await();

      expect(ctx.virtualismMechanics.has(DND_ABILITY_CHECK_MECHANIC_ID)).toBe(false);
      expect(ctx.virtualismMechanics.has(DND_ATTACK_ROLL_MECHANIC_ID)).toBe(false);

      const dndFork = ctx.plugin(dnd5ePlugin, { seedOnStart: false });
      await dndFork.await();

      expect(ctx.virtualismMechanics.has(DND_ABILITY_CHECK_MECHANIC_ID)).toBe(true);
      expect(ctx.virtualismMechanics.has(DND_ATTACK_ROLL_MECHANIC_ID)).toBe(true);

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

      // Locate deterministic callIndex values yielding Nat 20, Nat 1, and mid roll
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

      // Nat 20 ability check -> critical_success; Nat 1 -> critical_failure
      const nat20Check = await ctx.virtualismMechanics.invoke(
        DND_ABILITY_CHECK_MECHANIC_ID,
        { ability: 'str', dc: 99 },
        makeMechanicContext('dnd-atk-seed', dndState, { turn: 1, step: 1, callIndex: nat20Idx }),
      );
      expect(nat20Check.ok && nat20Check.data['outcome']).toBe('critical_success');

      const nat1Check = await ctx.virtualismMechanics.invoke(
        DND_ABILITY_CHECK_MECHANIC_ID,
        { ability: 'str', proficient: 'expertise', bonus: 20, dc: 5 },
        makeMechanicContext('dnd-atk-seed', dndState, { turn: 1, step: 1, callIndex: nat1Idx }),
      );
      expect(nat1Check.ok && nat1Check.data['outcome']).toBe('critical_failure');

      // Nat 20 attack auto-hits AC 99 AND doubles damage dice (2d8+3 -> 4d8+3)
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
        expect(critRun1.data['attackBonus']).toBe(5);
        expect(critRun1.data['keptD20']).toBe(20);
        expect(critRun1.data['toHitTotal']).toBe(25);
        expect(critRun1.data['hitOutcome']).toBe('critical_hit');
        expect(critRun1.data['damageFormula']).toBe('4d8+3');
        const dmgRolls = critRun1.data['damageRolls'];
        expect(Array.isArray(dmgRolls) && dmgRolls.length === 4).toBe(true);
        if (Array.isArray(dmgRolls)) {
          const sum = dmgRolls.reduce((acc, v) => acc + Number(v), 0);
          expect(critRun1.data['damageTotal']).toBe(sum + 3);
        }
      }

      // Nat 1 attack auto-misses even with +50 bonus vs AC 1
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

      // Normal hit vs miss around AC boundary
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
      expect(hitRes.ok && hitRes.data['hitOutcome']).toBe('hit');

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
      expect(missRes.ok && missRes.data['hitOutcome']).toBe('miss');

      // Invalid damageDice rejected cleanly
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
      expect(badDice.ok && badDice.data['valid']).toBe(false);

      // Disposing plugin unwinds both D&D mechanics cleanly!
      await dndFork.dispose();
      expect(ctx.virtualismMechanics.has(DND_ABILITY_CHECK_MECHANIC_ID)).toBe(false);
      expect(ctx.virtualismMechanics.has(DND_ATTACK_ROLL_MECHANIC_ID)).toBe(false);

      db.close();
    } finally {
      await ctx.fiber.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('seeds all 6 D&D 5e Sunken Star-Citadel layers idempotently, validates guards, and supports Paladin/Wizard hot-swap', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vt-demo-dnd5e-pack-'));
    const ctx = new Context();
    try {
      const db = new VirtualismDbService(ctx, { dbPath: join(dir, 'pack.sqlite') });
      const assets = new VirtualismAssetsService(ctx, { db, rootDir: dir });
      const signal = new AbortController().signal;

      expect(buildDnd5eDemoArchiveBytes().byteLength).toBeGreaterThan(500);

      const first = await ensureDnd5eDemoSeeded(assets, signal);
      expect(first?.kind).toBe('imported-fast');

      const rulesLayer = assets.getLayer(DND5E_RULES_LAYER_ID);
      const paladinLayer = assets.getLayer(DND5E_PALADIN_LAYER_ID);
      const wizardLayer = assets.getLayer(DND5E_WIZARD_LAYER_ID);
      const seraphinaLayer = assets.getLayer(DND5E_SERAPHINA_LAYER_ID);
      const worldLayer = assets.getLayer(DND5E_WORLD_LAYER_ID);
      const campaignLayer = assets.getLayer(DND5E_CAMPAIGN_RECIPE_ID);

      expect(rulesLayer?.kind).toBe('vlayer');
      expect(rulesLayer?.ownerProjectId).toBeUndefined();
      expect(rulesLayer?.folder).toBe('dnd5e/rules');
      expect(rulesLayer?.tags).toEqual(['D&D 5e', '规则', 'SRD 5.1']);
      expect(rulesLayer !== undefined && isSharedLibraryLayer(rulesLayer)).toBe(true);

      expect(paladinLayer?.kind).toBe('vlayer');
      expect(paladinLayer?.ownerProjectId).toBeUndefined();
      expect(paladinLayer?.folder).toBe('dnd5e/characters');
      expect(paladinLayer?.tags).toEqual(['D&D 5e', '角色']);
      expect(paladinLayer !== undefined && isSharedLibraryLayer(paladinLayer)).toBe(true);

      expect(wizardLayer?.kind).toBe('vlayer');
      expect(wizardLayer?.ownerProjectId).toBeUndefined();
      expect(wizardLayer?.folder).toBe('dnd5e/characters');
      expect(wizardLayer?.tags).toEqual(['D&D 5e', '角色']);
      expect(wizardLayer !== undefined && isSharedLibraryLayer(wizardLayer)).toBe(true);

      expect(seraphinaLayer?.kind).toBe('vlayer');
      expect(seraphinaLayer?.ownerProjectId).toBeUndefined();
      expect(seraphinaLayer?.folder).toBe('dnd5e/characters');
      expect(seraphinaLayer?.tags).toEqual(['D&D 5e', '角色']);
      expect(seraphinaLayer !== undefined && isSharedLibraryLayer(seraphinaLayer)).toBe(true);

      expect(worldLayer?.kind).toBe('vlayer');
      expect(worldLayer?.ownerProjectId).toBe(DND5E_CAMPAIGN_RECIPE_ID);
      expect(worldLayer?.folder).toBe('dnd5e/worlds');
      expect(worldLayer?.tags).toEqual(['D&D 5e', '地下城', '场景']);
      expect(
        worldLayer !== undefined && isProjectLocalLayer(worldLayer, DND5E_CAMPAIGN_RECIPE_ID),
      ).toBe(true);
      expect(worldLayer !== undefined && isSharedLibraryLayer(worldLayer)).toBe(false);
      expect(worldLayer !== undefined && isTopLevelProject(worldLayer)).toBe(false);

      expect(campaignLayer?.kind).toBe('vrecipe');
      expect(campaignLayer?.ownerProjectId).toBeUndefined();
      expect(campaignLayer?.folder).toBe('dnd5e');
      expect(campaignLayer?.tags).toEqual(['D&D 5e', '跑团战役', 'CRPG']);
      expect(campaignLayer !== undefined && isTopLevelProject(campaignLayer)).toBe(true);

      const seraphinaActor = readCastCapability(
        assets.getLayer(DND5E_SERAPHINA_LAYER_ID)?.capabilities,
      ).actors[DND5E_SERAPHINA_ID];
      expect(seraphinaActor).toBeDefined();
      if (seraphinaActor?.presentation.avatar !== undefined) {
        expect(seraphinaActor.presentation.accentHue).toBe(152);
        const cas = await assets.readCasAsset(
          extractCasSha256(seraphinaActor.presentation.avatar),
          signal,
        );
        expect(cas?.mimeType).toBe('image/svg+xml');
      } else {
        throw new Error('Expected Seraphina CAS avatar');
      }

      const orderedPaladin = linearizeLayerIncludes([DND5E_CAMPAIGN_RECIPE_ID], (id) =>
        assets.getLayer(id),
      );
      expect(orderedPaladin.map((l) => l.id)).toEqual([
        DND5E_RULES_LAYER_ID,
        DND5E_WORLD_LAYER_ID,
        DND5E_SERAPHINA_LAYER_ID,
        DND5E_PALADIN_LAYER_ID,
        DND5E_CAMPAIGN_RECIPE_ID,
      ]);

      const foldedPaladin = foldLayerStack(orderedPaladin);
      expect(foldedPaladin.hasStateTracking).toBe(true);
      expect(foldedPaladin.activeToolNames).toEqual([
        'commit_turn_effects',
        'render_a2ui',
        'resolve_mechanic',
      ]);
      expect(foldedPaladin.initialWorldState['pc']).toMatchObject({
        name: '瓦伦',
        hp: 28,
        maxHp: 28,
        ac: 18,
      });

      const publicView = projectPublicStateView(
        foldedPaladin.initialWorldState,
        foldedPaladin.stateContract,
      );
      expect(Object.hasOwn(publicView, 'secrets')).toBe(false);

      for (const trigger of foldedPaladin.triggers) {
        if (trigger.guard !== undefined) {
          expect(
            evaluateWhen(trigger.guard, { state: foldedPaladin.initialWorldState, turn: 1 }).ok,
          ).toBe(true);
        }
      }

      const ambushOpening = readOpeningsCapability(foldedPaladin.capabilities).find(
        (o) => o.id === 'opening-bridge-ambush',
      );
      expect(ambushOpening?.stateOverrides).toBeDefined();
      if (ambushOpening?.stateOverrides !== undefined) {
        const ambushState = mergeWorldState(
          foldedPaladin.initialWorldState,
          ambushOpening.stateOverrides,
          foldedPaladin.stateContract,
          { allowSecretWrites: true },
        ).nextState;
        const combatRule = foldedPaladin.triggers.find((t) => t.id === 'rule:dnd-combat-loop');
        expect(
          combatRule?.guard !== undefined &&
            evaluateWhen(combatRule.guard, { state: ambushState, turn: 1 }).ok,
        ).toBe(true);
      }

      // Swapping Paladin -> Wizard cleanly replaces playerPersona & stats
      const orderedWizard = linearizeLayerIncludes(
        [
          DND5E_RULES_LAYER_ID,
          DND5E_WORLD_LAYER_ID,
          DND5E_SERAPHINA_LAYER_ID,
          DND5E_WIZARD_LAYER_ID,
        ],
        (id) => assets.getLayer(id),
      );
      const foldedWizard = foldLayerStack(orderedWizard);
      expect(readCastCapability(foldedWizard.capabilities).playerPersona?.name).toContain('莱拉');
      expect(foldedWizard.initialWorldState['pc']).toMatchObject({
        name: '莱拉',
        hp: 20,
        ac: 15,
        spellSlots1: 4,
      });

      // Second invocation is idempotent
      expect(await ensureDnd5eDemoSeeded(assets, signal)).toBeNull();

      db.close();
    } finally {
      await ctx.fiber.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
