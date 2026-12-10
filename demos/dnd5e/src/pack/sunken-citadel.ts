import type { ArchiveImportOutcome, VirtualismAssetsService } from '@virtualism/assets';
import {
  BUILTIN_CAPABILITY_IDS,
  type CharacterId,
  type LayerId,
  type PromptLayerDef,
  parseCharacterId,
  parseLayerId,
} from '@virtualism/shared';
import { strToU8, zipSync } from 'fflate';

export const DND5E_DEMO_PACKAGE_NAME = '@virtualism/demo-dnd5e' as const;
export const DND5E_DEMO_VERSION = '1.0.0' as const;

export const DND5E_SERAPHINA_ID: CharacterId = parseCharacterId('seraphina');

export const DND5E_RULES_LAYER_ID: LayerId = parseLayerId('dnd-5e-srd-rules');
export const DND5E_PALADIN_LAYER_ID: LayerId = parseLayerId('dnd-pc-valen-paladin');
export const DND5E_WIZARD_LAYER_ID: LayerId = parseLayerId('dnd-pc-lyra-wizard');
export const DND5E_SERAPHINA_LAYER_ID: LayerId = parseLayerId('dnd-companion-seraphina');
export const DND5E_WORLD_LAYER_ID: LayerId = parseLayerId('dnd-world-sunken-citadel');
export const DND5E_CAMPAIGN_RECIPE_ID: LayerId = parseLayerId('dnd-campaign-sunken-citadel');

export const SERAPHINA_AVATAR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
  <rect width="128" height="128" rx="24" fill="#0f1f1a" />
  <circle cx="64" cy="64" r="46" fill="#17332a" stroke="#6ee7b7" stroke-width="3" />
  <path d="M36 98 C40 70, 88 70, 92 98 Z" fill="#1e4d3e" />
  <path d="M44 58 C44 36, 84 36, 84 58 L80 72 L48 72 Z" fill="#235c49" />
  <circle cx="64" cy="54" r="14" fill="#e6f7ef" />
  <path d="M74 22 A11 11 0 1 1 58 22 A8 8 0 1 0 74 22 Z" fill="#a7f3d0" />
  <path d="M26 96 L42 36" stroke="#d1fae5" stroke-width="2.5" stroke-linecap="round" />
  <path d="M30 40 C20 56, 20 76, 30 92" fill="none" stroke="#6ee7b7" stroke-width="2.5" />
</svg>`;

export function buildDndRulesLayer(): PromptLayerDef {
  return {
    id: DND5E_RULES_LAYER_ID,
    version: DND5E_DEMO_VERSION,
    title: 'D&D 5e 核心规则与地下城主引擎 (SRD 5.1)',
    summary:
      '基于 D&D 5e SRD 5.1 的地下城主裁决协议、同态角色与战斗状态契约、条件触发规则，以及实时 A2UI 角色面板与战术选择卡指引。',
    kind: 'vlayer',
    folder: 'dnd5e/rules',
    tags: ['D&D 5e', '规则', 'SRD 5.1'],
    capabilities: {
      [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
      [BUILTIN_CAPABILITY_IDS.mechanics]: true,
      [BUILTIN_CAPABILITY_IDS.a2ui]: true,
    },
    state: {
      fieldsPatch: {
        pc: {
          kind: 'object',
          visibility: 'public',
          properties: {
            name: { kind: 'string', description: '冒险者姓名' },
            classTitle: { kind: 'string', description: '职业与等级头衔' },
            level: { kind: 'integer', min: 1, max: 20, description: '角色等级' },
            hp: { kind: 'integer', min: 0, maxRef: 'maxHp', description: '当前生命值 HP' },
            maxHp: { kind: 'integer', min: 1, max: 300, description: '最大生命值' },
            ac: { kind: 'integer', min: 1, max: 30, description: '护甲等级 AC' },
            gold: { kind: 'integer', min: 0, description: '随身金币 (GP)' },
            proficiencyBonus: { kind: 'integer', min: 2, max: 6, description: '熟练加值' },
            spellSlots1: {
              kind: 'integer',
              min: 0,
              maxRef: 'maxSpellSlots1',
              description: '当前剩余一环法术位',
            },
            maxSpellSlots1: {
              kind: 'integer',
              min: 0,
              max: 10,
              description: '一环法术位上限',
            },
            potions: { kind: 'integer', min: 0, max: 20, description: '治疗药水数量' },
            abilities: {
              kind: 'object',
              properties: {
                str: { kind: 'integer', min: 1, max: 30, description: '力量 STR' },
                dex: { kind: 'integer', min: 1, max: 30, description: '敏捷 DEX' },
                con: { kind: 'integer', min: 1, max: 30, description: '体质 CON' },
                int: { kind: 'integer', min: 1, max: 30, description: '智力 INT' },
                wis: { kind: 'integer', min: 1, max: 30, description: '感知 WIS' },
                cha: { kind: 'integer', min: 1, max: 30, description: '魅力 CHA' },
              },
            },
          },
        },
        combat: {
          kind: 'object',
          visibility: 'public',
          properties: {
            active: { kind: 'boolean', description: '是否处于战斗回合' },
            round: { kind: 'integer', min: 0, max: 99, description: '当前战斗轮次' },
            zone: { kind: 'string', description: '当前所在地下城区域' },
            enemies: {
              kind: 'collection',
              description: '当前遭遇敌人列表（被击败后以 null 删除键）',
              itemFields: {
                name: { kind: 'string', description: '敌人名称' },
                hp: { kind: 'integer', min: 0, maxRef: 'maxHp', description: '敌人当前生命值' },
                maxHp: { kind: 'integer', min: 1, max: 300, description: '敌人最大生命值' },
                ac: { kind: 'integer', min: 1, max: 30, description: '敌人护甲等级 AC' },
                note: { kind: 'string', description: '战术态势备注' },
              },
            },
          },
        },
        quest: {
          kind: 'object',
          visibility: 'public',
          properties: {
            stage: { kind: 'string', description: '当前冒险章节与目标阶段' },
            companionTrust: {
              kind: 'integer',
              min: 0,
              max: 100,
              description: '同行伙伴塞拉芬娜的信任度',
            },
          },
        },
        secrets: {
          kind: 'object',
          visibility: 'secret',
          properties: {
            starRuneWord: {
              kind: 'string',
              visibility: 'secret',
              description: '星界符文回廊的解除真言',
            },
            bossPhylacteryCracked: {
              kind: 'boolean',
              visibility: 'secret',
              description: '沃尔加斯爵士命匣是否已碎裂',
            },
            hiddenVaultHint: {
              kind: 'string',
              visibility: 'secret',
              description: '圣坛隐藏密室机关与宝物位置',
            },
          },
        },
      },
      initialStateMerge: {
        pc: {
          name: '无名旅人',
          classTitle: '冒险者 (Lv.1)',
          level: 1,
          hp: 12,
          maxHp: 12,
          ac: 12,
          gold: 15,
          proficiencyBonus: 2,
          spellSlots1: 0,
          maxSpellSlots1: 0,
          potions: 1,
          abilities: {
            str: 10,
            dex: 10,
            con: 10,
            int: 10,
            wis: 10,
            cha: 10,
          },
          conditions: [],
          inventory: ['火把 ×2', '麻绳 (50尺)'],
        },
        combat: {
          active: false,
          round: 0,
          zone: '坍塌钟塔前庭',
          enemies: {},
        },
        quest: {
          stage: '钟塔前庭',
          companionTrust: 15,
          clues: [],
        },
        secrets: {
          starRuneWord: 'ASTRAL-DAWN-7',
          bossPhylacteryCracked: false,
          hiddenVaultHint: '祭坛后方第三块星纹石砖可按下开启密室，藏有「晨曦微光护符 (+1 AC)」',
        },
      },
    },
    sections: {
      'rules:dm-protocol': {
        order: 50,
        title: 'D&D 5e 地下城主裁决协议',
        content: [
          '你是严谨且富有戏剧张力的 D&D 5e (SRD 5.1) 地下城主（DM），负责以身临其境的中文奇幻叙事主持本次跑团：',
          '1. **戏剧演出格式**：环境与行动结算使用 <narration>...</narration>；同伴塞拉芬娜的台词使用 <speech char="seraphina" emotion="calm|alert|serious">...</speech>。',
          '2. **严禁口胡骰点（先裁决、后叙事）**：',
          '   - 凡涉及不确定结果的属性/技能/豁免检定（察觉、奥秘、潜行、游说、运动、死亡豁免等），必须在撰写结果叙事之前调用 resolve_mechanic(mechanicId: "dnd_ability_check", params: { ability, skill, proficient, dc, mode })；工具会自动从 worldState 读取 pc.abilities.<ability> 与 pc.proficiencyBonus。',
          '   - 凡涉及武器攻击、法术攻击或敌人反击，必须在撰写命中/伤害描写之前调用 resolve_mechanic(mechanicId: "dnd_attack_roll", params: { attacker, target, weaponOrSpell, attackBonus | ability, targetAc, damageDice, damageType, mode })。Nat 20 重击与伤害骰翻倍均由引擎自动结算。',
          '   - 玩家成功破译暗门或符文秘闻时，调用 resolve_mechanic(mechanicId: "reveal_secret", params: { secretPath }) 揭示受保护的秘密字段（如 "secrets.starRuneWord" 或 "secrets.hiddenVaultHint"）。',
          '3. **回合状态同步**：完成叙事后，只要 HP、治疗药水、一环法术位、金币、行囊、状态效果、敌人 HP 或任务线索/信任度发生变动，务必调用 commit_turn_effects 提交 stateMerge（数值增减使用 {"$delta": N}，敌人 HP 归零时在 combat.enemies 中设为 null 删除）。',
          '4. **双通道实时 A2UI 跑团面板**（每次状态或场景变化时调用 render_a2ui）：',
          '   - 持久右侧冒险者状态栏（surfaceId: "dnd-party-hud", slot: "hud"）：使用 Card + StatBar（HP 绑定 {"$state":"/pc/hp"} 与 max {"$state":"/pc/maxHp"}，一环法术位绑定 {"$state":"/pc/spellSlots1"} 与 max {"$state":"/pc/maxSpellSlots1"}）+ KeyValueList / Badge 展示 AC（{"$state":"/pc/ac"}）、金币（{"$state":"/pc/gold"}）、治疗药水（{"$state":"/pc/potions"}）、当前区域（{"$state":"/combat/zone"}）与当前遭遇敌人概况。',
          '   - 回合内战术行动卡（surfaceId: "dnd-turn-actions", slot: "inline"）：提供 2～4 个贴合当前局势的 D&D 行动按钮（使用 mode: "turn" 发起武器攻击、施法、技能检定或探索决策；当玩家受伤且仍有治疗药水时，额外提供一个 mode: "local" 的快捷饮药按钮，stateMerge 为 {"pc":{"hp":{"$delta":7},"potions":{"$delta":-1}}}，summaryForNextTurn 为"快捷饮用一瓶治疗药水，恢复 7 点生命值"）。',
        ].join('\n'),
      },
    },
    triggers: {
      'rule:dnd-combat-loop': {
        order: 10,
        channel: 'rule',
        guard: 'state.combat.active == true',
        anchors: ['攻击', '挥砍', '施法', '射箭', '闪避', 'attack', 'cast', 'smite'],
        cue: '进入战斗回合交锋，武器攻击、施放法术与敌人反击结算',
        content: [
          '【D&D 5e 战斗回合循环指令】：当前处于活跃战斗中（combat.active == true）。',
          '- 先用 dnd_attack_roll 结算玩家本回合的攻击或法术，再酌情结算塞拉芬娜的掩护射击，并在同一回合内对所有仍存活的敌人调用 dnd_attack_roll 结算反击（以玩家当前 pc.ac 作为 targetAc）。',
          '- 叙述完战况后调用 commit_turn_effects：用 {"$delta": -damage} 扣减受击者 HP、将 HP <= 0 的敌人置为 null 从 combat.enemies 移除，并推进 combat.round {"$delta": 1}。',
          '- 当全部敌人被击败时，务必设置 combat.active = false、combat.round = 0，并更新任务阶段与 inline 战利品/探索行动卡。',
        ].join('\n'),
      },
      'rule:dnd-bloodied-warning': {
        order: 20,
        channel: 'rule',
        guard: 'state.pc.hp <= 10 && state.pc.hp > 0',
        cue: '生命值危急重伤濒死喘息',
        content:
          '【重伤濒危警报】：玩家当前生命值危急（pc.hp <= 10）。请在叙事中渲染护甲裂痕、呼吸急促与视野晃动的紧张感，通过塞拉芬娜或战术行动卡提醒玩家可饮用治疗药水（pc.potions）、使用圣疗/护盾术或寻找掩体撤步。',
      },
      'rule:dnd-death-save': {
        order: 30,
        channel: 'rule',
        guard: 'state.pc.hp <= 0',
        cue: '倒地昏迷死亡豁免检定',
        content:
          '【倒地与死亡豁免规则】：玩家 HP 已归零陷入昏迷倒地状态！请立即调用 resolve_mechanic(mechanicId: "dnd_ability_check", params: { ability: "con", skill: "死亡豁免检定 Death Save", dc: 10 })：掷出 Nat 20 立刻恢复 1 HP 清醒；>= 10 记一次成功；< 10 记一次失败（Nat 1 记两次失败）。同时安排塞拉芬娜在险境中掩护逼近并试图喂下急救药水稳定伤势。',
      },
      'rule:dnd-slots-depleted': {
        order: 40,
        channel: 'rule',
        guard: 'state.pc.spellSlots1 <= 0',
        anchors: ['法术', '圣斩', '飞弹', '护盾术', '短休', '长休'],
        cue: '一环法术位耗尽，只能使用戏法或通过休息恢复',
        content:
          '【法术位耗尽约束】：玩家的一环法术位已全部耗尽（pc.spellSlots1 <= 0）。在完成短休/长休恢复前，严禁施放任何消耗一环法术位的法术或至圣斩（仅可使用戏法、普通武器攻击、药水或非消耗特性），并在叙事中描写魔力干涸的体感。',
      },
    },
  };
}

export function buildDndPaladinLayer(): PromptLayerDef {
  return {
    id: DND5E_PALADIN_LAYER_ID,
    version: DND5E_DEMO_VERSION,
    title: 'D&D 角色卡：瓦伦 · 晨曦圣武士 (Lv.3)',
    summary:
      '三级人类晨曦之誓圣武士角色卡（HP 28 / AC 18 / STR 16 / CHA 16），擅长重甲前排、至圣斩爆发与圣疗援助，可在组合器中一键替换为法师角色卡。',
    kind: 'vlayer',
    folder: 'dnd5e/characters',
    tags: ['D&D 5e', '角色'],
    capabilities: {
      [BUILTIN_CAPABILITY_IDS.cast]: {
        playerPersona: {
          name: '瓦伦 · 晨曦圣武士 (Lv.3)',
          description:
            '立下晨曦之誓的三级人类圣武士，身披精钢链甲、手持长剑与晨曦纹章盾，以坚定信念与光耀圣力庇护同行者。',
        },
      },
    },
    state: {
      initialStateMerge: {
        pc: {
          name: '瓦伦',
          classTitle: '晨曦圣武士 (Lv.3)',
          level: 3,
          hp: 28,
          maxHp: 28,
          ac: 18,
          gold: 35,
          proficiencyBonus: 2,
          spellSlots1: 3,
          maxSpellSlots1: 3,
          potions: 2,
          abilities: {
            str: 16,
            dex: 10,
            con: 14,
            int: 10,
            wis: 12,
            cha: 16,
          },
          conditions: [],
          inventory: ['长剑 (1d8+3 挥砍)', '晨曦纹章盾 (+2 AC)', '治疗药水 ×2', '圣徽'],
        },
      },
    },
    sections: {
      'pc:sheet': {
        order: 150,
        title: '玩家角色卡 · 瓦伦（晨曦圣武士 Lv.3）',
        content: [
          '【冒险者档案】瓦伦（Valen），人类，晨曦之誓圣武士 Lv.3。',
          '- 核心战斗数值：HP 28/28，AC 18（链甲 16 + 晨曦纹章盾 +2），熟练加值 +2，一环法术位 3/3。',
          '- 六维属性：力量 STR 16 (+3) | 敏捷 DEX 10 (+0) | 体质 CON 14 (+2) | 智力 INT 10 (+0) | 感知 WIS 12 (+1) | 魅力 CHA 16 (+3)。',
          '- 武器与核心职业特性：',
          '  * 长剑斩击：近战武器攻击 +5 命中（STR +3，熟练 +2），伤害 1d8+3 挥砍。',
          '  * 至圣斩（Divine Smite）：近战命中时可消耗 1 个一环法术位注入光耀神力，造成额外 +2d8 光耀伤害（总计 3d8+3；对不死生物/邪魔再追加 +1d8，即 4d8+3！）。',
          '  * 圣疗（Lay on Hands）：拥有 15 点治疗池，动作触碰自身或同伴恢复指定生命值或解除一处毒素/疾病。',
          '  * 神圣感知（Divine Sense）：可感知 60 尺内不死生物、天界或邪魔的灵光方位。',
          '- 熟练项（proficient: "proficient"）：运动 Athletics (STR)、游说 Persuasion (CHA)、宗教 Religion (INT)、感知豁免 (WIS)、魅力豁免 (CHA)。',
        ].join('\n'),
      },
    },
  };
}

export function buildDndWizardLayer(): PromptLayerDef {
  return {
    id: DND5E_WIZARD_LAYER_ID,
    version: DND5E_DEMO_VERSION,
    title: 'D&D 角色卡：莱拉 · 星象法师 (Lv.3)',
    summary:
      '可热插拔替换的三级精灵星象法师角色卡（HP 20 / AC 15 / INT 17 / 一环法术位 4），拥有奥秘专精、火焰箭、魔法飞弹、燃烧之手与护盾术。',
    kind: 'vlayer',
    folder: 'dnd5e/characters',
    tags: ['D&D 5e', '角色'],
    capabilities: {
      [BUILTIN_CAPABILITY_IDS.cast]: {
        playerPersona: {
          name: '莱拉 · 星象法师 (Lv.3)',
          description:
            '钻研星界符文与元素塑能的三级高等精灵法师，身着法师护甲、手持星图法书与水晶奥术法器，擅长远程法术火力与奥秘解谜。',
        },
      },
    },
    state: {
      initialStateMerge: {
        pc: {
          name: '莱拉',
          classTitle: '星象法师 (Lv.3)',
          level: 3,
          hp: 20,
          maxHp: 20,
          ac: 15,
          gold: 40,
          proficiencyBonus: 2,
          spellSlots1: 4,
          maxSpellSlots1: 4,
          potions: 2,
          abilities: {
            str: 8,
            dex: 14,
            con: 14,
            int: 17,
            wis: 13,
            cha: 12,
          },
          conditions: ['法师护甲 (AC 15)'],
          inventory: ['星图法书', '水晶奥术法器 (+5 法术命中)', '治疗药水 ×2', '仪式银粉'],
        },
      },
    },
    sections: {
      'pc:sheet': {
        order: 150,
        title: '玩家角色卡 · 莱拉（星象法师 Lv.3）',
        content: [
          '【冒险者档案】莱拉（Lyra），精灵，星象塑能/预言法师 Lv.3。',
          '- 核心战斗数值：HP 20/20，AC 15（已常驻法师护甲 13 + DEX +2），熟练加值 +2，法术攻击 +5，法术豁免 DC 13，一环法术位 4/4。',
          '- 六维属性：力量 STR 8 (-1) | 敏捷 DEX 14 (+2) | 体质 CON 14 (+2) | 智力 INT 17 (+3) | 感知 WIS 13 (+1) | 魅力 CHA 12 (+1)。',
          '- 戏法与一环法术表：',
          '  * 火焰箭（Fire Bolt，戏法，不耗法术位）：远程法术攻击 +5 命中，伤害 1d10 火焰。',
          '  * 魔法飞弹（Magic Missile，消耗 1 法术位）：射出三枚必中光矢，共造成 3d4+3 力场伤害（可分摊或集火单个目标）。',
          '  * 燃烧之手（Burning Hands，消耗 1 法术位）：15 尺锥形烈焰，范围内目标需通过 DC 13 敏捷豁免，失败受 3d6 火焰伤害，成功减半。',
          '  * 护盾术（Shield，反应消耗 1 法术位）：受击瞬间令 AC 临时提升至 20 直到下一回合开始。',
          '- 熟练项：奥秘 Arcana (INT，**专精 proficient: "expertise"**，总加值 +7！)、调查 Investigation (INT)、历史 History (INT)、智力豁免 (INT)、感知豁免 (WIS)。',
        ].join('\n'),
      },
    },
  };
}

export function buildDndSeraphinaLayer(): PromptLayerDef {
  return {
    id: DND5E_SERAPHINA_LAYER_ID,
    version: DND5E_DEMO_VERSION,
    title: 'D&D 同行伙伴：塞拉芬娜 · 银月游侠',
    summary:
      '敏锐果敢的幽暗地域巡林客（银月游侠）同行伙伴，擅长长弓远程火力掩护、陷阱侦察与遗迹向导，随信任度提升解锁隐藏身世支线。',
    kind: 'vlayer',
    folder: 'dnd5e/characters',
    tags: ['D&D 5e', '角色'],
    capabilities: {
      [BUILTIN_CAPABILITY_IDS.cast]: {
        actors: {
          [DND5E_SERAPHINA_ID]: {
            id: DND5E_SERAPHINA_ID,
            name: '塞拉芬娜',
            aliases: ['Seraphina', '银月游侠', '游侠'],
            presentation: {
              avatar: './media/seraphina.svg',
              sprites: {
                calm: './media/seraphina.svg',
                alert: './media/seraphina.svg',
                serious: './media/seraphina.svg',
              },
              accentHue: 152,
            },
          },
        },
      },
    },
    sections: {
      'companion:seraphina': {
        order: 220,
        title: '同行伙伴 · 塞拉芬娜（银月游侠）',
        actor: DND5E_SERAPHINA_ID,
        content: [
          '塞拉芬娜（Seraphina）是受雇并自愿随行的木精灵幽暗追猎者游侠（Gloom Stalker Ranger），披墨绿色林地斗篷，背负一柄镶有银月徽记的紫杉长弓。',
          '- 性格与语风：目光锐利、言简意赅、冷静务实，面对危险总是先听风声与足迹；嘴上克制，却会在生死关头毫不犹豫为玩家拉弓掩护。',
          '- 支援战斗数据：银月长弓远程攻击 +6 命中，伤害 1d8+3 穿刺（可在玩家遭遇战中调用 dnd_attack_roll 协助压制或补刀，但不抢占玩家主角戏份）。',
          '- 侦察专长：精通地下城暗影潜行、追踪脚印与辨识陷阱，可根据玩家提问给出具体且克制的战术建议。',
        ].join('\n'),
      },
    },
    triggers: {
      'companion:elven-oath': {
        order: 100,
        channel: 'lore',
        guard: 'state.quest.companionTrust >= 25',
        cue: '信任加深，提起银月林地与失踪兄长的往事',
        lifecycle: {
          stickyTurns: 2,
        },
        actor: DND5E_SERAPHINA_ID,
        content:
          '【塞拉芬娜的银月誓言（高信任解锁）】：塞拉芬娜已真正信任玩家。她低声吐露自己进入坠星圣坛的真正缘由——三年前她的兄长阿兰尼斯率银月小队深入此地试图封印星界裂隙，却一去不返。她箭囊里留着兄长遗落的月长石破魔箭，并指出若能在幽影圣坛击碎沃尔加斯爵士背后的魂火命匣，便能大幅削弱这位不死骑士的护甲庇护。',
      },
    },
  };
}

export function buildDndWorldLayer(): PromptLayerDef {
  return {
    id: DND5E_WORLD_LAYER_ID,
    version: DND5E_DEMO_VERSION,
    title: 'D&D 地下城设定：坠星圣坛 (The Sunken Star-Citadel)',
    summary:
      '三段式古典奇幻地下城模组：坍塌钟塔前庭、星界符文回廊与幽影圣坛。怪物图鉴与机关线索全部置于 Tier 2 混合触发层，保持 Prefix KV Cache 精炼高效。',
    kind: 'vlayer',
    ownerProjectId: DND5E_CAMPAIGN_RECIPE_ID,
    folder: 'dnd5e/worlds',
    tags: ['D&D 5e', '地下城', '场景'],
    sections: {
      'world:citadel-overview': {
        order: 100,
        title: '地下城总览 · 坠星圣坛',
        content: [
          '【坠星圣坛（The Sunken Star-Citadel）】是一座在百年前陨星坠落时沉入裂谷深处的古代星象神殿。如今裂隙中的幽蓝星辉再度躁动，周边商队失踪、死灵气息漫出地表。',
          '地下城由三个渐进区域构成：',
          '1. **区域一 · 坍塌钟塔与断桥前庭**：半塌的石制吊桥横跨幽暗裂谷，残留着近期营火灰烬与绿皮斥候的伏击痕迹。',
          '2. **区域二 · 星界符文回廊**：两侧矗立着披翼石雕与刻满古老星象铭文的石碑，隐藏着奥术压力板陷阱与可破译的星界暗门密室。',
          '3. **区域三 · 幽影圣坛**：穹顶倒悬着碎裂星辰水晶的仪式大殿，不朽骸骨骑士「沃尔加斯爵士」正端坐于紫黑魂火王座之上守护星界裂隙。',
        ].join('\n'),
      },
    },
    triggers: {
      'bestiary:goblin-ambushers': {
        order: 10,
        channel: 'lore',
        anchors: ['哥布林', '伏击', '吊桥', '短弓', 'goblin'],
        cue: '断桥阴影里的绿皮斥候、冷箭偷袭与弯刀撕咬',
        scanWindowTurns: 3,
        lifecycle: {
          stickyTurns: 2,
        },
        content: [
          '【怪物图鉴 · 哥布林伏击者（Goblin Ambusher）】',
          '- 防御与生命：AC 13（皮甲），HP 9/9。',
          '- 攻击方式：短弓远程攻击 +4 命中（1d6+2 穿刺）；弯刀近战攻击 +4 命中（1d6+2 挥砍）。',
          '- 战术特性：灵巧脱身（Nimble Escape）——常依托断桥石柱打完冷箭后迅速躲藏，但士气脆弱，若同伴瞬间被重击秒杀可能惊慌逃窜或求饶招供。',
        ].join('\n'),
      },
      'bestiary:runic-gargoyle': {
        order: 20,
        channel: 'lore',
        anchors: ['石像鬼', '雕像', '符文守卫', 'gargoyle'],
        cue: '回廊两侧双翼石雕苏醒扑击',
        scanWindowTurns: 3,
        lifecycle: {
          stickyTurns: 2,
        },
        content: [
          '【怪物图鉴 · 符文石像鬼（Runic Gargoyle）】',
          '- 防御与生命：AC 15（花岗岩躯壳），HP 22/22。',
          '- 攻击方式：利爪近战攻击 +4 命中（1d6+2 穿刺）。',
          '- 特殊抗性：对非魔法、非精金武器的钝击/穿刺/挥砍伤害具有抗性（伤害减半），但至圣斩光耀伤害与法术伤害可造成全额打击；若玩家念出星界真言（secrets.starRuneWord）可令其陷入停机休眠！',
        ].join('\n'),
      },
      'bestiary:sir-vaelgor-boss': {
        order: 30,
        channel: 'lore',
        anchors: ['沃尔加斯', '骸骨骑士', '圣坛首领', '黑焰巨剑', 'vaelgor'],
        cue: '幽影圣坛王座上的不死骸骨骑士苏醒，紫黑魂火与死灵威压',
        scanWindowTurns: 3,
        lifecycle: {
          stickyTurns: 2,
        },
        content: [
          '【首领图鉴 · 不朽骸骨骑士 沃尔加斯爵士（Sir Vaelgor, Oathbreaker Knight）】',
          '- 防御与生命：AC 16（古黑曜板甲；若命匣碎裂则 AC 降至 14），HP 36/36，不死生物（Undead）。',
          '- 攻击方式：黯蚀巨剑近战攻击 +6 命中，伤害 1d10+3 挥砍（附带紫黑死灵魂火 +1d4 死灵，可用额外检定或合并表达 1d10+5 死灵/挥砍）。',
          '- 弱点与机制：受到光耀（Radiant）伤害时承受额外 +1d6 易伤痛击；圣坛后方的紫晶魂火命匣若被击碎（AC 12, HP 10），其黑曜护盾崩裂，AC 永久降至 14。',
        ].join('\n'),
      },
      'dungeon:star-rune-corridor': {
        order: 40,
        channel: 'lore',
        anchors: ['符文', '石碑', '回廊', '铭文', '暗门', '密室', 'rune'],
        cue: '辨认古老星界铭文、解除走廊奥术陷阱或寻找隐藏密室',
        scanWindowTurns: 3,
        lifecycle: {
          stickyTurns: 2,
        },
        content: [
          '【机关与密室裁决 · 星界符文回廊】',
          '- **破译星界铭文**：要求 DC 13 奥秘（Arcana, INT）检定。成功时调用 reveal_secret(secretPath: "secrets.starRuneWord") 获取解除真言，可安全关闭回廊奥术陷阱并令符文石像鬼停机。',
          '- **侦察暗门与压力板**：要求 DC 14 察觉（Perception, WIS）检定。成功时察觉地面微陷的星纹压力板，并调用 reveal_secret(secretPath: "secrets.hiddenVaultHint") 揭示隐藏密室机关；开启密室可获得「晨曦微光护符（佩戴后 pc.ac +1）」与 30 金币。',
          '- 若贸然踩踏未解除的星纹地砖，触发奥术射线陷阱（敏捷豁免 DC 13，失败受 2d6 力场伤害，成功减半）。',
        ].join('\n'),
      },
    },
  };
}

export function buildDndCampaignRecipeLayer(): PromptLayerDef {
  return {
    id: DND5E_CAMPAIGN_RECIPE_ID,
    version: DND5E_DEMO_VERSION,
    title: 'D&D 5e 跑团配方：坠星圣坛远征',
    summary:
      '开箱即玩的 4 层模块化 D&D 5e (SRD 5.1) 跑团配方：核心规则引擎 + 坠星圣坛地下城 + 银月游侠塞拉芬娜 + 瓦伦圣武士（可在组合器中一键切换为星象法师莱拉）。',
    kind: 'vrecipe',
    folder: 'dnd5e',
    tags: ['D&D 5e', '跑团战役', 'CRPG'],
    includes: [
      DND5E_RULES_LAYER_ID,
      DND5E_WORLD_LAYER_ID,
      DND5E_SERAPHINA_LAYER_ID,
      DND5E_PALADIN_LAYER_ID,
    ],
    capabilities: {
      [BUILTIN_CAPABILITY_IDS.openings]: {
        items: {
          'opening-citadel-gate': {
            id: 'opening-citadel-gate',
            order: 10,
            title: '探索开局：火把照亮的坠星前庭',
            stateOverrides: {
              combat: {
                active: false,
                round: 0,
                zone: '坍塌钟塔前庭',
                enemies: {},
              },
              quest: {
                stage: '钟塔前庭',
              },
            },
            segments: [
              {
                kind: 'narration',
                id: 'dnd-open-1-n1',
                markdown:
                  '冷冽的裂谷夜风卷过半塌的钟塔拱门，手中的火把将潮湿青石墙上的星象浮雕照得明灭不定。前方三十步外是一座悬于深渊之上的古旧石制吊桥，桥对面幽暗的回廊深处隐约透出冰冷的星辉微光；桥头散落着尚未彻底凉透的营火余烬与几枚凌乱的尖爪脚印。',
                closed: true,
              },
              {
                kind: 'speech',
                id: 'dnd-open-1-s1',
                characterId: DND5E_SERAPHINA_ID,
                attributes: { emotion: 'alert' },
                markdown:
                  '嘘——先压低火把。桥墩阴影里有新鲜的哥布林箭羽，不会超过半小时。我们是先仔细侦察断桥暗处的埋伏，还是直接压上去试探他们的虚实？',
                closed: true,
              },
            ],
          },
          'opening-bridge-ambush': {
            id: 'opening-bridge-ambush',
            order: 20,
            title: '遭遇战开局：断桥上的哥布林冷箭！',
            stateOverrides: {
              combat: {
                active: true,
                round: 1,
                zone: '坍塌吊桥',
                enemies: {
                  goblin_1: {
                    name: '哥布林斥候甲',
                    hp: 9,
                    maxHp: 9,
                    ac: 13,
                    note: '持短弓据守高处断柱',
                  },
                  goblin_2: {
                    name: '哥布林刀手乙',
                    hp: 9,
                    maxHp: 9,
                    ac: 13,
                    note: '逼近桥头挥舞弯刀',
                  },
                },
              },
              quest: {
                stage: '断桥遭遇战',
              },
            },
            segments: [
              {
                kind: 'narration',
                id: 'dnd-open-2-n1',
                markdown:
                  '“嗖——！”一支黑羽短箭贴着石栏擦出火花！刚踏上坍塌吊桥，断柱阴影与桥头碎石后便窜出两道绿皮身影。高处的哥布林斥候正再度搭箭瞄准，另一名手持锈蚀弯刀的哥布林刀手则怪叫着朝桥头猛扑而来——**战斗第一轮（Round 1）打响！**',
                closed: true,
              },
              {
                kind: 'speech',
                id: 'dnd-open-2-s1',
                characterId: DND5E_SERAPHINA_ID,
                attributes: { emotion: 'serious' },
                markdown: '高处那个交给我牵制，你挡住桥头冲上来的刀手——准备迎战！',
                closed: true,
              },
            ],
          },
        },
      },
    },
  };
}

/**
 * Builds an in-memory canonical `.vtavern` fast-data archive containing all 6 modular D&D 5e
 * Sunken Star-Citadel layers/recipe and Seraphina's SVG avatar.
 */
export function buildDnd5eDemoArchiveBytes(): Uint8Array {
  const pkgManifest = {
    name: DND5E_DEMO_PACKAGE_NAME,
    version: DND5E_DEMO_VERSION,
    description: 'Virtualism demo plugin: D&D 5e SRD 5.1 Sunken Star-Citadel campaign layers',
    virtualism: {
      schemaVersion: 1,
      layers: [
        './layers/dnd-5e-srd-rules.json',
        './layers/dnd-pc-valen-paladin.json',
        './layers/dnd-pc-lyra-wizard.json',
        './layers/dnd-companion-seraphina.json',
        './layers/dnd-world-sunken-citadel.json',
        './layers/dnd-campaign-sunken-citadel.json',
      ],
    },
  };

  return zipSync(
    {
      'package.json': strToU8(JSON.stringify(pkgManifest, null, 2)),
      'layers/media/seraphina.svg': strToU8(SERAPHINA_AVATAR_SVG),
      'layers/dnd-5e-srd-rules.json': strToU8(JSON.stringify(buildDndRulesLayer(), null, 2)),
      'layers/dnd-pc-valen-paladin.json': strToU8(JSON.stringify(buildDndPaladinLayer(), null, 2)),
      'layers/dnd-pc-lyra-wizard.json': strToU8(JSON.stringify(buildDndWizardLayer(), null, 2)),
      'layers/dnd-companion-seraphina.json': strToU8(
        JSON.stringify(buildDndSeraphinaLayer(), null, 2),
      ),
      'layers/dnd-world-sunken-citadel.json': strToU8(
        JSON.stringify(buildDndWorldLayer(), null, 2),
      ),
      'layers/dnd-campaign-sunken-citadel.json': strToU8(
        JSON.stringify(buildDndCampaignRecipeLayer(), null, 2),
      ),
    },
    { level: 6 },
  );
}

/**
 * Idempotently seeds the 6 D&D 5e Sunken Star-Citadel layers/recipe + SVG avatar into
 * `VirtualismAssetsService` whenever `dnd-campaign-sunken-citadel` is not yet present.
 */
export async function ensureDnd5eDemoSeeded(
  assets: VirtualismAssetsService,
  signal: AbortSignal,
): Promise<ArchiveImportOutcome | null> {
  signal.throwIfAborted();
  if (assets.getLayer(DND5E_CAMPAIGN_RECIPE_ID) !== undefined) {
    return null;
  }
  return assets.importArchive(buildDnd5eDemoArchiveBytes(), { signal });
}
