// @vitest-environment happy-dom
import { Context } from '@deepseek-ai/cordis';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  formatCasAssetUri,
  parseCasSha256,
  parseCharacterId,
  parseLayerId,
  SessionId,
} from '@virtualism/shared';
import {
  createTavernI18nService,
  createTavernLiveSessionBridge,
  createTavernRpcClient,
  createTavernStoryUIService,
  createTavernThemeService,
  DEFAULT_STORY_RENDERER_ID,
  LocalizationProvider,
  MechanicRollCard,
  registerBuiltInSliceI18nResources,
  type StoryRenderActions,
  type StoryRenderData,
  type TavernA2UIService,
  type TavernShellContextValue,
  TavernShellProvider,
} from '@virtualism/web/client';
import { afterEach, describe, expect, it } from 'vitest';
import * as dndClientPlugin from '../client.ts';
import {
  computeDndAbilityModifier,
  DND_ABILITY_CHECK_CARD_ID,
  DND_ATTACK_ROLL_CARD_ID,
  DND5E_CRPG_RENDERER_ID,
  DndCrpgStageRenderer,
  isDnd5eStorySession,
  projectDndCrpgViewModel,
} from '../client.ts';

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

function makeStubShell(
  overrides: Pick<TavernShellContextValue, 'theme' | 'i18n' | 'storyUI'>,
): TavernShellContextValue {
  const emptyA2UI: TavernA2UIService = {
    getSnapshot: () => ({ revision: 0, componentNames: [] }),
    subscribe: () => () => undefined,
    registerCatalogComponent: () => () => undefined,
    getComponent: () => undefined,
    listComponentNames: () => [],
  };
  return {
    theme: overrides.theme,
    i18n: overrides.i18n,
    a2ui: emptyA2UI,
    ...(overrides.storyUI !== undefined ? { storyUI: overrides.storyUI } : {}),
    liveSession: createTavernLiveSessionBridge(),
    rpc: createTavernRpcClient({
      call: async () => ({
        ok: false,
        error: { code: 'UNUSED', message: 'unused', details: {} },
      }),
    }),
    remote: {} as TavernShellContextValue['remote'],
    activePanel: 'chat',
    previousWorkspacePanel: 'chat',
    activeSettingsSection: 'appearance',
    setActivePanel: () => undefined,
    openSettings: () => undefined,
    setSettingsSection: () => undefined,
    exitSettings: () => undefined,
    activeSessionId: SessionId('sess-dnd-1'),
    setActiveSessionId: () => undefined,
    renderSlot: () => null,
    SessionProvider: ({ children }) => <>{children}</>,
  };
}

describe('@virtualism/demo-dnd5e/client (projection, mechanic cards, CRPG stage & Cordis plugin)', () => {
  afterEach(() => {
    cleanup();
  });

  it('matches D&D 5e sessions by layerOrder, scenarioId, or pc.abilities while ignoring non-D&D stories', () => {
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
          layerOrder: [parseLayerId('harbor-chronicle')],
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
    expect(vm.combat.active).toBe(true);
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

  it('mounts via Cordis dsh.client plugin, renders D&D MechanicRollCards in en-US & zh-CN, runs interactive CRPG stage, and cleanly disposes', async () => {
    const rootCtx = new Context();
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeCoreI18n = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const storyUI = createTavernStoryUIService(() => null);

    const baseFork = rootCtx.plugin((ctx) => {
      ctx.provide('tavernI18n', i18nCtrl.service);
      ctx.provide('tavernStoryUI', storyUI);
    });
    await baseFork.await();

    const dndFork = rootCtx.plugin(dndClientPlugin);
    await dndFork.await();

    try {
      // 1. Plugin registered renderer + both mechanic cards on ctx.tavernStoryUI
      expect(storyUI.listRendererIds()).toEqual([DND5E_CRPG_RENDERER_ID]);
      expect(storyUI.getSnapshot().mechanicCardIds).toEqual([
        DND_ATTACK_ROLL_CARD_ID,
        DND_ABILITY_CHECK_CARD_ID,
      ]);

      const dndData = makeBaseStoryData({
        layerOrder: [parseLayerId('dnd-campaign-sunken-citadel')],
      });
      expect(storyUI.resolveRenderer(dndData).id).toBe(DND5E_CRPG_RENDERER_ID);
      expect(storyUI.resolveRenderer(dndData).label).toBe('D&D 5e Game UI');

      // 2. MechanicRollCard from @virtualism/web/client delegates to plugin-registered D&D cards in en-US and zh-CN
      const shellValue = makeStubShell({
        theme: themeCtrl.service,
        i18n: i18nCtrl.service,
        storyUI,
      });

      const cardsView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <MechanicRollCard
              invocation={{
                callId: 'dnd-1',
                name: 'resolve_mechanic',
                argumentsRaw:
                  '{"mechanicId":"dnd_ability_check","params":{"ability":"int","skill":"Arcana","dc":13,"mode":"advantage"}}',
                status: 'success',
                resultJson: {
                  mechanicId: 'dnd_ability_check',
                  ok: true,
                  valid: true,
                  ability: 'int',
                  skill: 'Arcana',
                  mode: 'advantage',
                  d20Rolls: [9, 17],
                  keptD20: 17,
                  abilityScore: 17,
                  abilityMod: 3,
                  proficiency: 'expertise',
                  appliedProfBonus: 4,
                  bonus: 0,
                  total: 24,
                  dc: 13,
                  outcome: 'success',
                },
              }}
            />
            <MechanicRollCard
              invocation={{
                callId: 'dnd-2',
                name: 'resolve_mechanic',
                argumentsRaw:
                  '{"mechanicId":"dnd_attack_roll","params":{"attacker":"Valen","target":"Sir Vaelgor","weaponOrSpell":"Longsword + Divine Smite","targetAc":16,"damageDice":"3d8+3"}}',
                status: 'success',
                resultJson: {
                  mechanicId: 'dnd_attack_roll',
                  ok: true,
                  valid: true,
                  attacker: 'Valen',
                  target: 'Sir Vaelgor',
                  weaponOrSpell: 'Longsword + Divine Smite',
                  mode: 'normal',
                  d20Rolls: [20],
                  keptD20: 20,
                  attackBonus: 5,
                  toHitTotal: 25,
                  targetAc: 16,
                  hitOutcome: 'critical_hit',
                  damageFormula: '6d8+3',
                  damageRolls: [6, 5, 7, 4, 8, 3],
                  damageModifier: 3,
                  damageTotal: 36,
                  damageType: 'Radiant',
                },
              }}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      expect(screen.getByText('D&D Ability Check')).toBeTruthy();
      expect(screen.getByText('INT · Arcana')).toBeTruthy();
      expect(screen.getByText('Advantage')).toBeTruthy();
      expect(screen.getByText('Total 24')).toBeTruthy();
      expect(screen.getByText('DC 13')).toBeTruthy();
      expect(screen.getByText('D&D Attack Roll')).toBeTruthy();
      expect(screen.getByText('Valen · Longsword + Divine Smite → Sir Vaelgor')).toBeTruthy();
      expect(screen.getByText('To Hit 25 vs AC 16')).toBeTruthy();
      expect(screen.getByText('Critical Hit! (Nat 20)')).toBeTruthy();
      expect(screen.getByText('Deals 36 Radiant damage')).toBeTruthy();

      i18nCtrl.service.setLocale('zh-CN');
      cardsView.rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <MechanicRollCard
              invocation={{
                callId: 'dnd-1-zh',
                name: 'resolve_mechanic',
                argumentsRaw: '{}',
                status: 'success',
                resultJson: {
                  mechanicId: 'dnd_ability_check',
                  ok: true,
                  valid: true,
                  ability: 'con',
                  skill: '死亡豁免检定',
                  mode: 'normal',
                  d20Rolls: [20],
                  keptD20: 20,
                  abilityScore: 14,
                  abilityMod: 2,
                  proficiency: 'none',
                  appliedProfBonus: 0,
                  bonus: 0,
                  total: 22,
                  dc: 10,
                  outcome: 'critical_success',
                },
              }}
            />
            <MechanicRollCard
              invocation={{
                callId: 'dnd-2-zh',
                name: 'resolve_mechanic',
                argumentsRaw: '{}',
                status: 'success',
                resultJson: {
                  mechanicId: 'dnd_attack_roll',
                  ok: true,
                  valid: true,
                  attacker: '瓦伦',
                  target: '哥布林伏击者',
                  weaponOrSpell: '长剑',
                  mode: 'normal',
                  d20Rolls: [1],
                  keptD20: 1,
                  attackBonus: 5,
                  toHitTotal: 6,
                  targetAc: 13,
                  hitOutcome: 'critical_miss',
                  damageFormula: '1d8+3',
                  damageRolls: [],
                  damageModifier: 3,
                  damageTotal: 0,
                  damageType: '挥砍',
                },
              }}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      expect(screen.getByText('D&D 属性检定')).toBeTruthy();
      expect(screen.getByText('大成功 (Nat 20)')).toBeTruthy();
      expect(screen.getByText('D&D 攻击检定')).toBeTruthy();
      expect(screen.getByText('失手 (Nat 1)')).toBeTruthy();
      cardsView.unmount();

      // 3. Interactive CRPG Stage Renderer test (target lock, Divine Smite, quick potion, sheet modal, free action modal)
      i18nCtrl.service.setLocale('en-US');
      const seraphinaId = parseCharacterId('seraphina');
      const promptsSubmitted: string[] = [];
      const localActionsSubmitted: unknown[] = [];

      const stageData = makeBaseStoryData({
        layerOrder: [
          parseLayerId('dnd-5e-srd-rules'),
          parseLayerId('dnd-world-sunken-citadel'),
          parseLayerId('dnd-companion-seraphina'),
          parseLayerId('dnd-pc-valen-paladin'),
        ],
        characters: {
          [seraphinaId]: {
            id: seraphinaId,
            version: '1.0.0',
            name: 'Seraphina',
            persona: { coreIdentity: 'Silvermoon Gloom Stalker' },
            presentation: {
              avatar: formatCasAssetUri(parseCasSha256('d'.repeat(64))),
              accentHue: 152,
            },
          },
        },
        worldState: {
          publicState: {
            pc: {
              name: 'Valen',
              classTitle: 'Dawn Paladin (Lv.3)',
              level: 3,
              hp: 18,
              maxHp: 28,
              ac: 18,
              gold: 35,
              proficiencyBonus: 2,
              spellSlots1: 3,
              maxSpellSlots1: 3,
              potions: 2,
              abilities: { str: 16, dex: 10, con: 14, int: 10, wis: 12, cha: 16 },
              conditions: ['Bless (+1d4)'],
              inventory: ['Longsword (1d8+3)', 'Dawn Crest Shield (+2 AC)', 'Holy Symbol'],
            },
            combat: {
              active: true,
              round: 1,
              zone: 'Collapsed Drawbridge',
              enemies: {
                goblin_1: {
                  name: 'Goblin Scout',
                  hp: 9,
                  maxHp: 9,
                  ac: 13,
                  note: 'Perched on broken pillar',
                },
                goblin_2: {
                  name: 'Goblin Cutthroat',
                  hp: 9,
                  maxHp: 9,
                  ac: 13,
                  note: 'Charging the bridgehead',
                },
              },
            },
            quest: {
              stage: 'Bridge Ambush',
              companionTrust: 28,
              clues: ['Silvermoon arrowhead'],
            },
          },
          recentChanges: {},
          latestTurn: 1,
          pendingSummaries: [],
          revision: 1,
        },
        conversation: {
          isStreaming: false,
          streamError: null,
          dramaXmlEnabled: true,
          turns: [
            {
              turn: 0,
              status: 'completed',
              openingTitle: 'Ambush on the Drawbridge',
              reasoning: [],
              roomEntries: [],
              toolCalls: [],
              segments: [
                {
                  kind: 'speech',
                  id: 'dnd-open-s1',
                  characterId: seraphinaId,
                  attributes: { emotion: 'serious' },
                  markdown: 'I will pin the archer—hold the bridgehead!',
                  closed: true,
                },
              ],
            },
          ],
        },
      });

      const stageActions: StoryRenderActions = {
        sendTurn: async (prompt) => {
          promptsSubmitted.push(prompt);
          return { ok: true };
        },
        cancelTurn: async () => ({ ok: true }),
        submitLocalAction: async (input) => {
          localActionsSubmitted.push(input);
        },
        clearHighlights: () => undefined,
        regenerateTurn: async () => undefined,
        editAndForkTurn: async () => undefined,
        switchBranch: () => undefined,
      };

      const stageView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <DndCrpgStageRenderer
              data={stageData}
              actions={stageActions}
              parts={{ conversationStream: null, composer: null }}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      expect(screen.getByText('Combat · Round 1')).toBeTruthy();
      expect(screen.getByText('18 / 28')).toBeTruthy();
      expect(screen.queryByRole('textbox')).toBeNull();

      const goblin2Select = stageView.container.querySelector('[data-dnd-enemy-select="goblin_2"]');
      expect(goblin2Select).not.toBeNull();
      if (goblin2Select instanceof HTMLElement) {
        fireEvent.click(goblin2Select);
      }
      await waitFor(() => {
        expect(screen.getByText('Target: Goblin Cutthroat')).toBeTruthy();
      });

      const smiteBtn = stageView.container.querySelector('[data-dnd-action="divine-smite"]');
      if (smiteBtn instanceof HTMLElement) {
        fireEvent.click(smiteBtn);
      }
      expect(promptsSubmitted[0]).toContain('Divine Smite');
      expect(promptsSubmitted[0]).toContain('Goblin Cutthroat');

      const potionBtn = stageView.container.querySelector('[data-dnd-hotbar-potion="true"]');
      if (potionBtn instanceof HTMLElement) {
        fireEvent.click(potionBtn);
      }
      expect(localActionsSubmitted).toHaveLength(1);

      const openSheetBtn = stageView.container.querySelector('[data-dnd-open-sheet-modal="true"]');
      if (openSheetBtn instanceof HTMLElement) {
        fireEvent.click(openSheetBtn);
      }
      await waitFor(() => {
        expect(document.querySelector('[data-dnd-hero-sheet="true"]')).not.toBeNull();
      });
      const strTile = document.querySelector('[data-dnd-ability="str"]');
      if (strTile instanceof HTMLElement) {
        fireEvent.click(strTile);
      }
      await waitFor(() => {
        expect(promptsSubmitted[1]).toContain('STR');
        expect(document.querySelector('[data-dnd-hero-sheet="true"]')).toBeNull();
      });

      const openInputBtn = stageView.container.querySelector('[data-dnd-open-input-modal="true"]');
      if (openInputBtn instanceof HTMLElement) {
        fireEvent.click(openInputBtn);
      }
      const textbox = await screen.findByRole('textbox');
      fireEvent.change(textbox, { target: { value: 'Vault over the railing' } });
      fireEvent.keyDown(textbox, { key: 'Enter', code: 'Enter' });
      await waitFor(() => {
        expect(promptsSubmitted[2]).toBe('Vault over the railing');
        expect(screen.queryByRole('textbox')).toBeNull();
      });

      stageView.unmount();

      // 4. Disposing Cordis fork cleanly unwinds renderer, mechanic cards, and i18n resources!
      await dndFork.dispose();
      expect(storyUI.listRendererIds()).toEqual([]);
      expect(storyUI.getSnapshot().mechanicCardIds).toEqual([]);
      expect(storyUI.resolveRenderer(dndData).id).toBe(DEFAULT_STORY_RENDERER_ID);
      expect(storyUI.resolveMechanicCard(DND_ABILITY_CHECK_CARD_ID)).toBeUndefined();
      expect(storyUI.resolveMechanicCard(DND_ATTACK_ROLL_CARD_ID)).toBeUndefined();
    } finally {
      await baseFork.dispose();
      await rootCtx.fiber.dispose();
      disposeCoreI18n();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });
});
