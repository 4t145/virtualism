import {
  formatCasAssetUri,
  parseCasSha256,
  parseCharacterId,
  parseLayerId,
  SessionId,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import type { StoryRenderData } from '../../shared/story-ui.ts';
import {
  computeDndAbilityModifier,
  isDnd5eStorySession,
  projectDndCrpgViewModel,
} from './model/dnd-projection.ts';

function makeBaseStoryData(overrides?: Partial<StoryRenderData>): StoryRenderData {
  return {
    sessionId: SessionId('sess-dnd-1'),
    mode: 'dm',
    hasStateTracking: true,
    conversation: {
      turns: [],
      isStreaming: false,
      streamError: null,
      dramaXmlEnabled: true,
    },
    characters: {},
    worldState: {
      publicState: {},
      recentChanges: {},
      latestTurn: 1,
      pendingSummaries: [],
      revision: 1,
    },
    hudSurfaces: [],
    a2uiSurfaces: {},
    ...overrides,
  };
}

describe('widgets/dnd-story-stage/model/dnd-projection', () => {
  it('matches D&D 5e sessions by layerOrder, scenarioId, or pc.abilities state contract while ignoring non-D&D stories', () => {
    expect(
      isDnd5eStorySession(
        makeBaseStoryData({
          layerOrder: [parseLayerId('dnd-5e-srd-rules'), parseLayerId('dnd-pc-valen-paladin')],
        }),
      ),
    ).toBe(true);

    expect(
      isDnd5eStorySession(
        makeBaseStoryData({
          layerOrder: [parseLayerId('custom-user-recipe')],
          worldState: {
            publicState: {
              pc: {
                name: 'Lyra',
                abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 13, cha: 12 },
              },
            },
            recentChanges: {},
            latestTurn: 0,
            pendingSummaries: [],
            revision: 1,
          },
        }),
      ),
    ).toBe(true);

    expect(
      isDnd5eStorySession(
        makeBaseStoryData({
          layerOrder: [parseLayerId('mistport-dm-chronicle')],
          worldState: {
            publicState: { stats: { hp: 20, maxHp: 20, sanity: 85 } },
            recentChanges: {},
            latestTurn: 1,
            pendingSummaries: [],
            revision: 1,
          },
        }),
      ),
    ).toBe(false);
  });

  it('projects Valen Paladin combat encounter, ability modifiers, bloodied state, latest D20 attack roll, and unlocked secrets', () => {
    expect(computeDndAbilityModifier(8)).toBe(-1);
    expect(computeDndAbilityModifier(10)).toBe(0);
    expect(computeDndAbilityModifier(17)).toBe(3);

    const seraphinaId = parseCharacterId('seraphina');
    const data = makeBaseStoryData({
      layerOrder: [parseLayerId('dnd-campaign-sunken-citadel')],
      characters: {
        [seraphinaId]: {
          id: seraphinaId,
          version: '1.0.0',
          name: '塞拉芬娜',
          persona: { coreIdentity: '银月游侠' },
          presentation: {
            avatar: formatCasAssetUri(parseCasSha256('e'.repeat(64))),
            accentHue: 152,
          },
        },
      },
      worldState: {
        publicState: {
          pc: {
            name: '瓦伦',
            classTitle: '晨曦圣武士 (Lv.3)',
            level: 3,
            hp: 9,
            maxHp: 28,
            ac: 18,
            gold: 35,
            proficiencyBonus: 2,
            spellSlots1: 2,
            maxSpellSlots1: 3,
            potions: 2,
            abilities: { str: 16, dex: 10, con: 14, int: 10, wis: 12, cha: 16 },
            conditions: ['祝福术 (+1d4)'],
            inventory: ['长剑 (1d8+3 挥砍)', '晨曦纹章盾 (+2 AC)', '圣徽'],
          },
          combat: {
            active: true,
            round: 2,
            zone: '坍塌吊桥',
            enemies: {
              goblin_1: {
                name: '哥布林斥候甲',
                hp: 3,
                maxHp: 9,
                ac: 13,
                note: '持短弓据守高处断柱',
              },
            },
          },
          quest: {
            stage: '断桥遭遇战',
            companionTrust: 28,
            clues: ['桥头发现银月徽记残片'],
          },
        },
        recentChanges: {
          'pc.hp': { path: 'pc.hp', kind: 'changed', numericDelta: -5, changedAtTurn: 2 },
          'combat.enemies.goblin_1.hp': {
            path: 'combat.enemies.goblin_1.hp',
            kind: 'changed',
            numericDelta: -6,
            changedAtTurn: 2,
          },
        },
        latestTurn: 2,
        pendingSummaries: [],
        revision: 3,
      },
      conversation: {
        isStreaming: false,
        streamError: null,
        dramaXmlEnabled: true,
        turns: [
          {
            turn: 2,
            status: 'completed',
            reasoning: [],
            roomEntries: [],
            segments: [
              {
                kind: 'speech',
                id: 's-1',
                characterId: seraphinaId,
                attributes: { emotion: 'alert' },
                markdown: '小心高处冷箭！',
                closed: true,
              },
            ],
            toolCalls: [
              {
                callId: 'sec-1',
                step: 1,
                name: 'resolve_mechanic',
                argumentsRaw: '{}',
                status: 'success',
                resultJson: {
                  mechanicId: 'reveal_secret',
                  unlocked: true,
                  secretPath: 'secrets.starRuneWord',
                  value: 'ASTRAL-DAWN-7',
                },
              },
              {
                callId: 'atk-1',
                step: 1,
                name: 'resolve_mechanic',
                argumentsRaw: '{}',
                status: 'success',
                resultJson: {
                  mechanicId: 'dnd_attack_roll',
                  attacker: '瓦伦',
                  target: '哥布林斥候甲',
                  weaponOrSpell: '长剑 + 至圣斩',
                  keptD20: 20,
                  toHitTotal: 25,
                  targetAc: 13,
                  hitOutcome: 'critical_hit',
                  damageTotal: 22,
                  damageType: '光耀',
                },
              },
            ],
          },
        ],
      },
    });

    const vm = projectDndCrpgViewModel(data);
    expect(vm.pc.archetype).toBe('paladin');
    expect(vm.pc.primaryWeapon).toBe('长剑');
    expect(vm.pc.vitalState).toBe('bloodied');
    expect(vm.pc.hpDelta).toBe(-5);
    expect(vm.pc.abilities.str.modifier).toBe(3);
    expect(vm.pc.abilities.cha.modifier).toBe(3);
    expect(vm.combat.active).toBe(true);
    expect(vm.combat.round).toBe(2);
    expect(vm.combat.enemies).toHaveLength(1);
    expect(vm.combat.enemies[0]?.hpDelta).toBe(-6);
    expect(vm.quest.elvenOathUnlocked).toBe(true);
    expect(vm.quest.unlockedSecrets).toEqual(['ASTRAL-DAWN-7']);
    expect(vm.companions[0]?.latestEmotion).toBe('alert');
    expect(vm.latestRoll).toMatchObject({
      kind: 'attack',
      keptD20: 20,
      hitOutcome: 'critical_hit',
      damageTotal: 22,
    });
  });
});
