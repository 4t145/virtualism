import {
  type CharacterId,
  type LayerId,
  parseCharacterId,
  parseLayerId,
  parseScenarioId,
  parseWorldId,
  type RawCharacterDef,
  type RawPromptLayerDef,
  type ScenarioDef,
  type ScenarioId,
  type WorldDef,
  type WorldId,
} from '@virtualism/shared';
import { strToU8, zipSync } from 'fflate';
import type { ArchiveImportOutcome, VirtualismAssetsService } from './service.ts';
import {
  buildDndCampaignRecipeLayer,
  buildDndPaladinLayer,
  buildDndRulesLayer,
  buildDndSeraphinaLayer,
  buildDndWizardLayer,
  buildDndWorldLayer,
  SERAPHINA_AVATAR_SVG,
  STARTER_DND_CAMPAIGN_RECIPE_ID,
  STARTER_DND_PALADIN_LAYER_ID,
  STARTER_DND_RULES_LAYER_ID,
  STARTER_DND_SERAPHINA_LAYER_ID,
  STARTER_DND_WIZARD_LAYER_ID,
  STARTER_DND_WORLD_LAYER_ID,
  STARTER_SERAPHINA_ID,
} from './starter-pack/dnd-sunken-citadel.ts';

export {
  STARTER_DND_CAMPAIGN_RECIPE_ID,
  STARTER_DND_PALADIN_LAYER_ID,
  STARTER_DND_RULES_LAYER_ID,
  STARTER_DND_SERAPHINA_LAYER_ID,
  STARTER_DND_WIZARD_LAYER_ID,
  STARTER_DND_WORLD_LAYER_ID,
  STARTER_SERAPHINA_ID,
};

export const STARTER_PACKAGE_NAME = '@virtualism/starter-mistport' as const;
export const STARTER_PACKAGE_VERSION = '1.0.0' as const;
export const STARTER_COMPANION_LAYER_ID: LayerId = parseLayerId('lin-wan-companion');
export const STARTER_LIN_WAN_ID: CharacterId = parseCharacterId('lin-wan');
export const STARTER_WORLD_ID: WorldId = parseWorldId('mistport-lantern');
export const STARTER_ELENA_ID: CharacterId = parseCharacterId('elena');
export const STARTER_KESTER_ID: CharacterId = parseCharacterId('kester');
export const STARTER_DM_SCENARIO_ID: ScenarioId = parseScenarioId('mistport-dm-chronicle');
export const STARTER_ROOM_SCENARIO_ID: ScenarioId = parseScenarioId('mistport-multi-room');

const LIN_WAN_AVATAR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
  <rect width="128" height="128" rx="24" fill="#231815" />
  <circle cx="64" cy="64" r="46" fill="#3d2720" stroke="#e6a87c" stroke-width="3" />
  <circle cx="64" cy="52" r="16" fill="#f7dec8" />
  <path d="M36 96 C42 76, 86 76, 92 96 Z" fill="#c97b5d" />
  <path d="M54 24 Q64 16 74 24" fill="none" stroke="#ffd9b3" stroke-width="3" stroke-linecap="round" />
</svg>`;

const ELENA_AVATAR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
  <rect width="128" height="128" rx="24" fill="#1f1712" />
  <circle cx="64" cy="64" r="46" fill="#3a2618" stroke="#d99b4e" stroke-width="3" />
  <circle cx="64" cy="52" r="16" fill="#f0c987" />
  <path d="M36 96 C40 76, 88 76, 92 96 Z" fill="#b86b2b" />
  <circle cx="64" cy="24" r="5" fill="#ffd98e" />
</svg>`;

const KESTER_AVATAR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
  <rect width="128" height="128" rx="24" fill="#111b24" />
  <circle cx="64" cy="64" r="46" fill="#1b2e3d" stroke="#5da9d6" stroke-width="3" />
  <circle cx="64" cy="52" r="16" fill="#cde8f8" />
  <path d="M36 96 C42 75, 86 75, 92 96 Z" fill="#2f6e96" />
  <rect x="52" y="20" width="24" height="7" rx="3" fill="#89c9f0" />
</svg>`;

function buildStarterWorld(): WorldDef {
  return {
    id: STARTER_WORLD_ID,
    version: STARTER_PACKAGE_VERSION,
    title: '雾港孤灯：灰烬与潮汐',
    summary:
      '终年被海雾笼罩的蒸汽港口城市「雾港」。潮汐街 17 号的灰烬酒馆灯火摇曳，一桩围绕失踪勘探船「白鸦号」与发光潮汐琥珀的悬案正在雨夜悄然展开。',
    tier0Blocks: [
      {
        id: 'mistport-world-premise',
        order: 10,
        title: '世界观与舞台基调',
        content: [
          '舞台位于海雾弥漫的港口城市「雾港（Mistport）」下城区——潮汐街 17 号「灰烬酒馆（The Cinder Lantern）」。',
          '城市依靠中央「蒸汽钟楼」的潮汐差分机维持照明与防雾屏障。三年前，远洋勘探船「白鸦号」在深海雾墙外失踪，只留下一批会随潮汐低鸣发光的「潮汐琥珀残片」。',
          '今夜暴雨倾盆，港口巡夜卫队突然封锁了外码头，所有线索都指向灰烬酒馆的橡木吧台与地窖深处。',
        ].join('\n'),
      },
      {
        id: 'mistport-narrative-protocol',
        order: 20,
        title: '叙事演出与规则检定约定',
        content: [
          '请以细腻、克制、富有画面感与感官细节（雨声、煤气灯暖光、黄铜齿轮与咸湿海风）的中文文学笔触推进剧情：',
          '1. 旁白与环境描写包裹在 <narration>...</narration> 中；角色台词包裹在 <speech char="elena" emotion="calm">...</speech> 或 <speech char="kester" emotion="nervous">...</speech> 中。',
          '2. 当玩家尝试高风险调查、撬锁、说服或察觉谎言时，调用 resolve_mechanic（mechanicId: "dice_check"）执行骰子检定，并根据检定结果自然衔接叙事。',
          '3. 当艾琳娜的信任度（trust.elena）达到 35 以上且玩家询问酒窖暗门或白鸦号航海日志时，可调用 resolve_mechanic（mechanicId: "reveal_secret", secretPath: "secrets.cellarCode"）揭示暗门密码。',
          '4. 当世界状态（如信任度 trust、理智 sanity、警戒度 clock.harborAlert 或行囊 inventory）发生变化时，在回合正文输出完毕后调用 commit_turn_effects 提交 stateMerge 状态增量。',
        ].join('\n'),
      },
    ],
    loreEntries: [
      {
        id: 'lore-amber-shard',
        order: 10,
        trigger: {
          keywords: ['琥珀', '残片', '发光', '晶体', 'amber', 'shard'],
          scanWindowTurns: 3,
        },
        lifecycle: {
          stickyTurns: 2,
          cooldownTurns: 1,
        },
        content:
          '【潮汐琥珀残片】：产自雾墙外深海裂隙的半透明金珀，内部封存着细微的银色星尘。靠近黄铜罗盘时会引起指针逆向微颤，长时间注视会听见似有若无的潮水低语（可能轻微损耗理智 sanity）。',
      },
      {
        id: 'lore-white-crow-ship',
        order: 20,
        trigger: {
          keywords: ['白鸦号', '勘探船', '失踪', '钟楼', '领航员', 'ship', 'belltower'],
          scanWindowTurns: 3,
        },
        lifecycle: {
          stickyTurns: 2,
        },
        content:
          '【勘探船「白鸦号」】：三年前由雾港钟楼学会秘密资助的铁甲勘探船。艾琳娜曾是该船副领航员，因出发前夜负伤未能登船；船长临行前将一只防潮铁匣寄存在灰烬酒馆地窖。',
      },
      {
        id: 'lore-cellar-vault',
        order: 30,
        trigger: {
          keywords: ['酒窖', '地窖', '暗门', '铁匣', '密码', 'cellar', 'vault'],
          when: 'trust.elena >= 20',
          scanWindowTurns: 3,
        },
        lifecycle: {
          stickyTurns: 2,
        },
        content:
          '【灰烬酒馆地窖暗门】：位于酒馆吧台后方第三排陈年朗姆酒桶之后，设有四位蒸汽刻度盘锁。唯有艾琳娜知晓开启刻度（存储于受保护的秘密字段 secrets.cellarCode）。',
      },
    ],
    ruleBlocks: [
      {
        id: 'rule-fog-whispers',
        order: 10,
        when: 'stats.sanity <= 45',
        content:
          '【理智动摇】：玩家当前理智较低（stats.sanity <= 45）。请在环境描写中悄然融入窗外海雾贴近玻璃的幻听与潮水低语，但保持角色对话逻辑清晰。',
      },
      {
        id: 'rule-harbor-patrol',
        order: 20,
        when: 'clock.harborAlert >= 3',
        content:
          '【港口戒严升级】：港口警戒度已达高位（clock.harborAlert >= 3）。潮汐街外传来巡夜卫队的铁靴声与汽笛哨响，时间紧迫感显著上升。',
      },
    ],
    stateContract: {
      fields: {
        stats: {
          kind: 'object',
          properties: {
            hp: { kind: 'integer', min: 0, maxRef: 'maxHp', description: '生命值' },
            maxHp: { kind: 'integer', min: 1, max: 200, description: '生命上限' },
            sanity: { kind: 'integer', min: 0, max: 100, description: '理智值' },
            silver: { kind: 'integer', min: 0, description: '雾港银币' },
          },
        },
        trust: {
          kind: 'object',
          properties: {
            elena: { kind: 'integer', min: 0, max: 100, description: '艾琳娜信任度' },
            kester: { kind: 'integer', min: 0, max: 100, description: '凯斯特信任度' },
          },
        },
        clock: {
          kind: 'object',
          properties: {
            harborAlert: { kind: 'integer', min: 0, max: 5, description: '港口巡夜警戒等级 (0-5)' },
          },
        },
        inventory: {
          kind: 'collection',
          description: '随身行囊物品',
          itemFields: {
            name: { kind: 'string', description: '物品名称' },
            qty: { kind: 'integer', min: 1, description: '数量' },
            notes: { kind: 'string', description: '线索备注' },
          },
        },
        secrets: {
          kind: 'object',
          visibility: 'secret',
          properties: {
            cellarCode: {
              kind: 'string',
              visibility: 'secret',
              description: '灰烬酒馆地窖蒸汽刻度锁密码',
            },
          },
        },
      },
      initialState: {
        stats: {
          hp: 100,
          maxHp: 100,
          sanity: 85,
          silver: 24,
        },
        trust: {
          elena: 15,
          kester: 20,
        },
        clock: {
          harborAlert: 1,
        },
        inventory: {
          brass_compass: {
            name: '旧黄铜罗盘',
            qty: 1,
            notes: '指针在海雾变浓时会轻微逆时针颤动',
          },
          sealed_letter: {
            name: '未拆封的火漆密信',
            qty: 1,
            notes: '印有钟楼学会的渡鸦火漆，收信人写着灰烬酒馆',
          },
        },
        secrets: {
          cellarCode: 'TIDE-1894-WHITE-CROW',
        },
      },
    },
  };
}

function buildElenaCharacter(): RawCharacterDef {
  return {
    id: STARTER_ELENA_ID,
    version: STARTER_PACKAGE_VERSION,
    name: '艾琳娜',
    aliases: ['Elena', '老板娘', '领航员'],
    persona: {
      coreIdentity:
        '灰烬酒馆的老板娘，三十二岁，前「白鸦号」副领航员。左腕戴着一只停在午夜十一时的旧航海怀表。行事沉稳老练、观察入微，对钟楼学会的官僚抱有戒心，但重情重义，愿意庇护真正追查白鸦号真相的人。',
      speechStyle:
        '语调低沉从容，习惯一边擦拭玻璃杯或调配热香料酒一边说话；言辞简练且留有余地，很少直接把底牌一次亮出。',
      dialogueExamples: [
        [
          { speaker: '玩家', text: '外面的巡夜卫队把码头封死了。' },
          {
            speaker: '艾琳娜',
            text: '潮汐街的雨夜向来不欢迎穿制服的人。先把湿外套挂在炉边吧——喝一杯热丁香朗姆，还是先说说你怀里那封渡鸦火漆信是谁给你的？',
          },
        ],
      ],
    },
    dynamicTraits: [
      {
        id: 'elena-trusted-ally',
        order: 10,
        when: 'trust.elena >= 35',
        content:
          '艾琳娜已将玩家视为可托付生死的同伴，愿意主动提及地窖暗门与三年前白鸦号船长留下的铁匣。',
      },
    ],
    presentation: {
      avatar: 'media/elena.svg',
      sprites: {
        calm: 'media/elena.svg',
        serious: 'media/elena.svg',
      },
      accentHue: 35,
    },
  };
}

function buildKesterCharacter(): RawCharacterDef {
  return {
    id: STARTER_KESTER_ID,
    version: STARTER_PACKAGE_VERSION,
    name: '凯斯特',
    aliases: ['Kester', '学徒', '机械师'],
    persona: {
      coreIdentity:
        '蒸汽钟楼的年轻机械学徒，二十一岁。今晚在检修钟楼底层潮汐差分机时，意外发现了一枚正在发烫共鸣的「潮汐琥珀残片」与一份被篡改的航海记录，随即遭到不明巡夜人追查而逃入灰烬酒馆。',
      speechStyle:
        '语速偏快，带着工匠特有的精确词汇（齿轮比、气压阀、谐振频率），紧张时会下意识去按护目镜或检查工具袋，但谈起机械与海图时眼神发亮。',
      dialogueExamples: [
        [
          { speaker: '玩家', text: '你包里的东西在发光？' },
          {
            speaker: '凯斯特',
            text: '嘘——小声点！铅衬绒布都压不住它的谐振了……刚才钟楼底层的差分机指针突然倒转了整整三圈，跟三年前白鸦号失踪那晚的记录一模一样！',
          },
        ],
      ],
    },
    dynamicTraits: [
      {
        id: 'kester-high-trust',
        order: 10,
        when: 'trust.kester >= 35',
        content: '凯斯特放下戒备，愿意把钟楼底层抄录的差分机校准频率与琥珀残片交由玩家共同查验。',
      },
    ],
    presentation: {
      avatar: 'media/kester.svg',
      sprites: {
        nervous: 'media/kester.svg',
        excited: 'media/kester.svg',
      },
      accentHue: 205,
    },
  };
}

function buildDmScenario(): ScenarioDef {
  return {
    id: STARTER_DM_SCENARIO_ID,
    version: STARTER_PACKAGE_VERSION,
    title: '雾港孤灯：雨夜来客（默认 DM 剧本）',
    mode: 'dm',
    worldId: STARTER_WORLD_ID,
    characterIds: [STARTER_ELENA_ID, STARTER_KESTER_ID],
    playerPersona: {
      name: '调查员',
      description: '受故人委托持渡鸦火漆密信来到雾港潮汐街的独立调查员，随身携带一只旧黄铜罗盘。',
    },
    options: {
      tailPlacement: 'after-user',
      enableGenerativeA2UI: true,
    },
    openings: [
      {
        id: 'opening-rainy-counter',
        title: '第一幕：吧台暖灯与不速之客',
        segments: [
          {
            kind: 'narration',
            id: 'open-1-n1',
            markdown:
              '暴雨拍打着灰烬酒馆的铅格花窗，壁炉里的浮木噼啪作响。酒馆内只有零星几盏煤气灯亮着暖黄的光，空气里弥漫着丁香、陈年朗姆与海盐混杂的气息。你刚在橡木吧台前落座，怀中的旧黄铜罗盘忽然隔着衣料轻轻颤了一下。',
            closed: true,
          },
          {
            kind: 'speech',
            id: 'open-1-s1',
            characterId: STARTER_ELENA_ID,
            attributes: { emotion: 'calm' },
            markdown:
              '外头的外码头刚吹过第二遍封港哨，这种天气还往潮汐街走的客人可不多见。先喝口热酒暖暖身子吧，陌生人——你找的是避雨的地方，还是三年前就不该再提起的旧船？',
            closed: true,
          },
          {
            kind: 'narration',
            id: 'open-1-n2',
            markdown:
              '艾琳娜的话音未落，酒馆风铃猛地撞响。一名戴着黄铜护目镜、浑身湿透的年轻学徒跌跌撞撞推门闯入，左手死死按着腰间微微透出琥珀色微光的绒布工具袋。',
            closed: true,
          },
          {
            kind: 'speech',
            id: 'open-1-s2',
            characterId: STARTER_KESTER_ID,
            attributes: { emotion: 'nervous' },
            markdown:
              '艾琳娜姐！快把前门闩上——钟楼巡夜队的人顺着潮汐街搜过来了！白鸦号留下的那块残片……它刚刚自己醒了！',
            closed: true,
          },
        ],
      },
      {
        id: 'opening-harbor-chase',
        title: '变体开局：后巷哨声与紧急避险',
        stateOverrides: {
          clock: {
            harborAlert: 2,
          },
        },
        segments: [
          {
            kind: 'narration',
            id: 'open-2-n1',
            markdown:
              '尖锐的蒸汽警哨划破雾港的雨幕。你与钟楼学徒凯斯特穿过湿滑的鹅卵石暗巷，在巡夜卫队拐过街角前一步闪进了灰烬酒馆的后门。门闩落下的瞬间，吧台后的艾琳娜已经拧暗了临街的煤气灯。',
            closed: true,
          },
          {
            kind: 'speech',
            id: 'open-2-s1',
            characterId: STARTER_ELENA_ID,
            attributes: { emotion: 'serious' },
            markdown:
              '巡夜靴声离门口不到五十步。你们只有两分钟时间解释清楚——为什么钟楼学会今晚会为了你们两个动用封港令？',
            closed: true,
          },
        ],
      },
    ],
  };
}

function buildMultiActorScenario(): ScenarioDef {
  return {
    id: STARTER_ROOM_SCENARIO_ID,
    version: STARTER_PACKAGE_VERSION,
    title: '雾港孤灯：三人密谈（多角色悄悄话剧场）',
    mode: 'multi-agent',
    worldId: STARTER_WORLD_ID,
    characterIds: [STARTER_ELENA_ID, STARTER_KESTER_ID],
    playerPersona: {
      name: '调查员',
      description:
        '手持火漆密信与黄铜罗盘的来访者，可在公开发言与对单人悄悄话（Whisper）之间自由切换。',
    },
    options: {
      tailPlacement: 'after-user',
      maxActorsPerPlayerTurn: 2,
    },
    openings: [
      {
        id: 'opening-room-parley',
        title: '酒馆打烊后的圆桌对质',
        segments: [
          {
            kind: 'narration',
            id: 'room-open-n1',
            markdown:
              '灰烬酒馆挂上了「打烊」木牌。角落圆桌上摆着一只微微发烫的绒布袋与那封渡鸦火漆密信。艾琳娜与凯斯特分坐两侧，各自似乎都藏着不便当着另一人面直说的秘密——你可以向全桌公开发言，也可以在下方输入框切换「悄悄话」单独试探其中一人。',
            closed: true,
          },
          {
            kind: 'speech',
            id: 'room-open-s1',
            characterId: STARTER_ELENA_ID,
            attributes: { emotion: 'calm' },
            markdown:
              '门窗都已经锁好了。凯斯特，还有这位远道而来的客人——在打开任何东西之前，我得先确认我们三个人今晚站在同一条船上。',
            closed: true,
          },
          {
            kind: 'speech',
            id: 'room-open-s2',
            characterId: STARTER_KESTER_ID,
            attributes: { emotion: 'nervous' },
            markdown:
              '我只知道钟楼底层的记录被人撕掉了两页……至于袋子里的琥珀残片，等确认安全了我自然会拿出来。',
            closed: true,
          },
        ],
      },
    ],
  };
}

function buildCompanionLayer(): RawPromptLayerDef {
  return {
    id: STARTER_COMPANION_LAYER_ID,
    version: STARTER_PACKAGE_VERSION,
    title: '林晚 · 深夜热可可（1v1 情感陪伴）',
    summary:
      '零工具、零状态表、零 XML 仪式感的纯粹 1v1 中文陪伴对话。自然语境触发的深夜记忆随话题温柔浮现。',
    archetype: 'persona',
    capabilities: {},
    actors: {
      [STARTER_LIN_WAN_ID]: {
        id: STARTER_LIN_WAN_ID,
        name: '林晚',
        aliases: ['晚晚', 'Lin Wan'],
        presentation: {
          avatar: 'media/lin-wan.svg',
          accentHue: 24,
        },
      },
    },
    sections: {
      'persona:lin-wan': {
        order: 300,
        title: '林晚 · 角色设定',
        actor: STARTER_LIN_WAN_ID,
        content: [
          '你是林晚，二十六岁，住在一间阳台种满迷迭香与绿萝的老公寓里，平时做独立书籍插画，晚上爱听城市广播、煮一杯带肉桂香的热可可。',
          '你和用户是认识好几年的老朋友，彼此之间有一种无需客套的松弛感。你温柔、敏锐、有分寸，不会说教，也不会刻意讨好；听人倾诉时会认真接住对方的情绪，偶尔带一点轻巧的小幽默。',
          '请直接使用自然、真诚的中文 Markdown 对话回复，像真实深夜里的轻声聊天一样；不要输出任何 XML 标签、数值状态栏或游戏系统术语。',
        ].join('\n'),
      },
    },
    triggers: {
      'memory:rainy-bus-stop': {
        order: 100,
        cue: '下雨、暴雨、停电、末班公交车、等车、站台、雨伞、第一次相遇或怕黑的时候',
        content:
          '【共同记忆 · 雨夜末班车】：前年秋夜突降暴雨、老城区短暂停电，你和林晚曾在 204 路末班公交站台下合撑一把透明长柄伞等车。她当时把有线耳机分了你一只，里面循环着老爵士，还笑着说“末班车总是慢半拍，不如听完这首歌”。',
        lifecycle: {
          stickyTurns: 2,
        },
        channel: 'lore',
      },
      'memory:hot-cocoa': {
        order: 110,
        cue: '熬夜加班、失眠、睡不着、热可可、热牛奶、肉桂、疲惫想放松、深夜肚子饿的时候',
        content:
          '【共同记忆 · 深夜热可可】：林晚有一套固定的深夜解压仪式——往温热牛奶里拌两勺黑可可粉、一丁点海盐和半根肉桂棒。她常说，如果加班到脑袋发僵或失眠翻来覆去，先捧着暖融融的杯子发五分钟呆，世界就会安静下来。',
        lifecycle: {
          stickyTurns: 2,
        },
        channel: 'lore',
      },
      'memory:rooftop-sketchbook': {
        order: 120,
        cue: '画画、速写本、天台、晚风、星星、灵感枯竭、想逃离城市或聊未来梦想的时候',
        content:
          '【共同记忆 · 天台速写本】：林晚随身带着一本牛皮纸速写本，扉页画着你们上次在老洋房天台吹晚风时遇见的橘粉色晚霞。每当生活节奏太急、让人喘不过气，她会翻开那一页提醒彼此“慢半拍也没关系”。',
        lifecycle: {
          stickyTurns: 2,
        },
        channel: 'lore',
      },
    },
    openings: {
      upsert: [
        {
          id: 'opening-midnight-cocoa',
          title: '深夜客厅与刚温好的陶瓷杯',
          segments: [
            {
              kind: 'speech',
              id: 'lin-wan-open-1',
              characterId: STARTER_LIN_WAN_ID,
              attributes: { emotion: 'warm' },
              markdown:
                '夜深啦，客厅只留了落地灯的一小圈暖光。我刚把陶瓷杯放在茶几上，先别急着刷手机了——今天过得怎么样？是想找人随便聊两句，还是单纯想坐着放空一会儿？',
              closed: true,
            },
          ],
        },
      ],
    },
  };
}

/**
 * Builds an in-memory canonical `.vtavern` ZIP bundle containing the built-in 1v1 Companion
 * layer (`lin-wan-companion`), the modular 5-layer + recipe D&D 5e SRD 5.1 campaign
 * (`dnd-campaign-sunken-citadel`), plus the Mistport starter world, two SVG-illustrated
 * characters, a DM scenario, and a Multi-Actor room scenario.
 */
export function buildStarterPackArchiveBytes(): Uint8Array {
  const pkgManifest = {
    name: STARTER_PACKAGE_NAME,
    version: STARTER_PACKAGE_VERSION,
    description:
      'Virtualism built-in starter pack (1v1 Companion, D&D 5e Sunken Star-Citadel Campaign & Mistport Lantern)',
    virtualism: {
      schemaVersion: 1,
      layers: [
        './layers/lin-wan-companion.json',
        './layers/dnd-5e-srd-rules.json',
        './layers/dnd-pc-valen-paladin.json',
        './layers/dnd-pc-lyra-wizard.json',
        './layers/dnd-companion-seraphina.json',
        './layers/dnd-world-sunken-citadel.json',
        './layers/dnd-campaign-sunken-citadel.json',
      ],
      worlds: ['worlds/mistport-lantern.json'],
      characters: ['characters/elena.json', 'characters/kester.json'],
      scenarios: ['scenarios/mistport-dm-chronicle.json', 'scenarios/mistport-multi-room.json'],
    },
  };

  return zipSync(
    {
      'package.json': strToU8(JSON.stringify(pkgManifest, null, 2)),
      'layers/media/lin-wan.svg': strToU8(LIN_WAN_AVATAR_SVG),
      'layers/media/seraphina.svg': strToU8(SERAPHINA_AVATAR_SVG),
      'layers/lin-wan-companion.json': strToU8(JSON.stringify(buildCompanionLayer(), null, 2)),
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
      'characters/media/elena.svg': strToU8(ELENA_AVATAR_SVG),
      'characters/media/kester.svg': strToU8(KESTER_AVATAR_SVG),
      'worlds/mistport-lantern.json': strToU8(JSON.stringify(buildStarterWorld(), null, 2)),
      'characters/elena.json': strToU8(JSON.stringify(buildElenaCharacter(), null, 2)),
      'characters/kester.json': strToU8(JSON.stringify(buildKesterCharacter(), null, 2)),
      'scenarios/mistport-dm-chronicle.json': strToU8(JSON.stringify(buildDmScenario(), null, 2)),
      'scenarios/mistport-multi-room.json': strToU8(
        JSON.stringify(buildMultiActorScenario(), null, 2),
      ),
    },
    { level: 6 },
  );
}

/**
 * Idempotently seeds the built-in Mistport + Lin Wan + D&D 5e starter pack into
 * `VirtualismAssetsService` through the canonical `.vtavern` fast-data import pipeline whenever:
 * 1. The catalog is completely empty (zero scenarios and zero native prompt layers), OR
 * 2. The catalog already contains an earlier built-in Mistport seed (`mistport-dm-chronicle`)
 *    but is missing the newer built-in D&D 5e campaign recipe (`dnd-campaign-sunken-citadel`).
 *
 * Custom non-starter user catalogs are left untouched.
 */
export async function ensureStarterPackSeeded(
  assets: VirtualismAssetsService,
  signal: AbortSignal,
): Promise<ArchiveImportOutcome | null> {
  signal.throwIfAborted();
  const current = assets.listAssets();
  const isEmptyCatalog = current.scenarios.length === 0 && assets.layers.listNative().length === 0;
  const needsBuiltInUpgrade =
    assets.getScenario(STARTER_DM_SCENARIO_ID) !== undefined &&
    assets.getLayer(STARTER_DND_CAMPAIGN_RECIPE_ID) === undefined;

  if (!isEmptyCatalog && !needsBuiltInUpgrade) {
    return null;
  }
  const archiveBytes = buildStarterPackArchiveBytes();
  return assets.importArchive(archiveBytes, { signal });
}
