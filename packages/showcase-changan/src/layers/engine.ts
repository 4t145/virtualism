import type { JsonObject, PromptLayerDef, StateFieldSchema } from '@virtualism/shared';
import { ENGINE_SCRIPTS } from './engine/scripts.ts';
import { SHICHEN_TIMELINE_TABLE, WARD_INVESTIGATION_CATALOG_TABLE } from './engine/tables.ts';
import {
  ENGINE_LAYER_ID,
  MECHANIC_IDS,
  SHOWCASE_MODULE_FOLDER,
  SHOWCASE_VERSION,
} from './manifest.ts';

const TEXT = { kind: 'string' } as const;

function text(description: string): StateFieldSchema {
  return { ...TEXT, description };
}

function secretText(description: string): StateFieldSchema {
  return { ...TEXT, visibility: 'secret', description };
}

/**
 * Public contract. Descriptions are terse on purpose: they are compiled into the
 * Tier-0 `<world_state_contract>` and the `commit_turn_effects` schema summary,
 * so every word here is paid for on every turn.
 */
const PUBLIC_FIELDS: Readonly<Record<string, StateFieldSchema>> = {
  shichen: {
    kind: 'object',
    description: '铜壶滴漏：上元夜距子正燃灯的余刻（仅由勘验/质证机制推进）',
    properties: {
      quarterName: text('当前刻名，如「酉正二刻」'),
      remainingQuarters: {
        kind: 'integer',
        min: 0,
        maxRef: 'maxQuarters',
        description: '距子正余刻，0 即火劫发动',
      },
      maxQuarters: { kind: 'integer', min: 1, max: 24, description: '滴漏总刻数' },
      phase: text('城中夜色阶段'),
      alertLevel: {
        kind: 'string',
        enumValues: ['暗流', '警讯', '告急', '危殆', '尘埃落定'],
        description: '紧迫等级',
      },
      currentWard: {
        kind: 'string',
        enumValues: ['jingansi', 'xishi', 'pingkang', 'huaiyuan', 'denglou'],
        description: '推事当前所在坊市 id',
      },
    },
  },
  dossier: {
    kind: 'object',
    description: '靖安司案卷',
    properties: {
      currentFocus: text('当前侦查焦点（一句话）'),
      breakthroughs: { kind: 'integer', min: 0, max: 3, description: '已攻破的口供数' },
      composure: { kind: 'integer', min: 0, max: 100, description: '推事心神威仪' },
      caseClosed: { kind: 'boolean', description: '是否已朱批结案' },
      verdictSummary: text('结案判词'),
    },
  },
  wards: {
    kind: 'collection',
    description: '涉案五坊，键为坊市 id',
    itemFields: {
      name: text('坊市名'),
      subtitle: text('方位与要点'),
      status: text('勘验状态短语'),
      inspected: { kind: 'boolean', description: '是否已勘验' },
      note: text('推事备注'),
    },
  },
  clues: {
    kind: 'collection',
    description: '证物匣，键为 clue id',
    itemFields: {
      title: text('证物名'),
      category: { kind: 'string', enumValues: ['物证', '文书', '档案'], description: '类别' },
      sourceWard: text('出处坊市 id'),
      summary: text('证物描述'),
      verified: { kind: 'boolean', description: '是否已核实或用于破供' },
    },
  },
  suspects: {
    kind: 'collection',
    description: '涉案人物，键为角色 id',
    itemFields: {
      name: text('姓名'),
      title: text('身份'),
      ward: text('关联坊市 id'),
      attitude: text('当前态度'),
      suspicion: { kind: 'integer', min: 0, max: 100, description: '嫌疑度' },
      statement: text('在案供词（破供后为翻供之词）'),
      contradictionBroken: { kind: 'boolean', description: '口供是否已被证物攻破' },
    },
  },
};

const CONTRADICTION_FIELDS: Readonly<Record<string, StateFieldSchema>> = {
  breakingClues: secretText('可直接戳破谎言的证物 id，逗号分隔'),
  gatedClues: secretText('须已破至少一份口供后方能奏效的证物 id'),
  unlockClueId: secretText('破供后解锁的秘密证物 id'),
  unlockClueTitle: secretText('秘密证物名'),
  unlockClueCategory: secretText('秘密证物类别'),
  unlockClueWard: secretText('秘密证物出处'),
  unlockClueSummary: secretText('秘密证物描述'),
  leadWard: secretText('破供后指向的坊市'),
  nextFocus: secretText('破供后的新侦查焦点'),
  secretReveal: secretText('破供时吐露的真相'),
  confession: secretText('翻供之词'),
  brokenAttitude: secretText('破供后的态度'),
  brokenSuspicion: {
    kind: 'integer',
    visibility: 'secret',
    min: 0,
    max: 100,
    description: '破供后的嫌疑度',
  },
  deflection: secretText('证物不中时的搪塞'),
  gatedDeflection: secretText('门槛证物过早出示时的搪塞'),
};

/**
 * The dark box. Redacted from `publicWorldState`, the narrator prompt, and the
 * browser; only sandbox scripts read it through `ctx.state.caseTruth`.
 */
const CASE_TRUTH_FIELD: StateFieldSchema = {
  kind: 'object',
  visibility: 'secret',
  description: '案件真相暗箱（仅沙盒机制可读）',
  properties: {
    culpritId: secretText('主谋角色 id'),
    cacheWard: secretText('油瓮转运处'),
    targetWard: secretText('火劫目标'),
    motive: secretText('动机'),
    conspiracy: secretText('布局经过'),
    ledgerTruth: secretText('兵部旧档真相'),
    contradictions: {
      kind: 'collection',
      visibility: 'secret',
      description: '质证比对表，键为嫌犯 id',
      itemFields: CONTRADICTION_FIELDS,
    },
  },
};

const INITIAL_WARDS: JsonObject = {
  jingansi: {
    name: '靖安司正堂',
    subtitle: '光德坊 · 案牍与望楼中枢',
    status: '坐镇',
    inspected: false,
    note: '',
  },
  xishi: {
    name: '西市波斯邸店',
    subtitle: '醴泉坊南 · 猛火油失窃处',
    status: '后巷火场未清',
    inspected: false,
    note: '',
  },
  pingkang: {
    name: '平康坊绛纱阁',
    subtitle: '右街 · 琵琶伎谢云娘居所',
    status: '未勘',
    inspected: false,
    note: '',
  },
  huaiyuan: {
    name: '怀远坊祆祠暗渠',
    subtitle: '西城水网 · 通兴庆宫引水渠',
    status: '未勘',
    inspected: false,
    note: '',
  },
  denglou: {
    name: '兴庆宫花萼灯楼',
    subtitle: '东内南垣 · 子正燃灯大典',
    status: '仪仗筹备中',
    inspected: false,
    note: '',
  },
};

const INITIAL_CLUES: JsonObject = {
  clue_tally: {
    title: '半枚烧焦的左金吾卫铜鱼符',
    category: '物证',
    sourceWard: 'xishi',
    summary:
      '自西市波斯邸店后巷的灰烬里扒出。鱼符自中剖开，仅存一半，鱼腹阴刻「左金吾卫」四字与半个「旅」字，边缘焦黑卷曲。',
    verified: false,
  },
  clue_manifest: {
    title: '西市波斯邸店猛火油入库残页',
    category: '文书',
    sourceWard: 'xishi',
    summary:
      '邸店入库簿被撕去半页，残存处记：「腊月廿三，大食商船来猛火油十二瓮，封泥完好，入后库。」可邸店报给市署的却是「船沉渭口，油尽没于水」。',
    verified: false,
  },
};

const INITIAL_SUSPECTS: JsonObject = {
  peizhao: {
    name: '裴昭',
    title: '左金吾卫旅帅',
    ward: 'denglou',
    attitude: '倨傲',
    suspicion: 35,
    statement:
      '酉初我领一队人在西市巡街，见波斯邸店后巷起火，便带人扑救。鱼符？我的鱼符好端端挂在腰上，你自己看。上元夜金吾不禁，城里几万盏灯，靖安司别拿半块焦铜耽误我的差事。',
    contradictionBroken: false,
  },
  alou: {
    name: '阿罗憾',
    title: '西市波斯邸店胡商掌柜',
    ward: 'xishi',
    attitude: '惶恐',
    suspicion: 45,
    statement:
      '大食的船在渭口沉了，十二瓮猛火油全喂了河神，市署有我的损耗单为证。后巷那把火？伙计打翻灯油，烧了几捆旧账，和油瓮没有半点干系。',
    contradictionBroken: false,
  },
  xieyun: {
    name: '谢云娘',
    title: '平康坊绛纱阁琵琶首座',
    ward: 'pingkang',
    attitude: '清冷',
    suspicion: 25,
    statement:
      '裴旅帅？见过两三回，听曲的客人罢了。今夜我去花萼楼下献艺，弹《破阵乐》，曲谱是教坊发的，人人都有。大人若要搜我的琵琶，请轻些——那是我娘留下的。',
    contradictionBroken: false,
  },
};

const INITIAL_CASE_TRUTH: JsonObject = {
  culpritId: 'peizhao',
  cacheWard: 'huaiyuan',
  targetWard: 'denglou',
  motive:
    '裴昭是天宝初年陇右烽燧孤军案的遗孤。其父为烽燧戍主，狼烟告急三日，兵部侍郎压下军报不发援兵，三百戍卒尽殁。裴昭不为伤人，只为在子正燃灯、圣驾御览之时焚毁花萼楼御前仪仗，逼圣人当众开诏，彻查兵部旧档。',
  conspiracy:
    '裴昭挟阿罗憾私贩大食硝石的账册，逼其伪造「渭口沉船」损耗单，将十二瓮猛火油留在长安；酉初以无牌夜舟自怀远坊祆祠暗渠起运，循引水渠东去，欲于子初前卡入花萼灯楼水轮底座的木架，以浸油麻绳引火。西市后巷那把火，是他焚毁硝石账册时不慎遗落半枚旧鱼符。',
  ledgerTruth:
    '谢云娘之父原是兵部驾部司书令史，天宝三载亲手誊录陇右告急军报，事后被灭口。她琵琶槽内《破阵乐》工尺谱的背页，正是兵部当年截留军报的签押原件；她另藏有一卷陇右戍卒名册抄本。',
  contradictions: {
    alou: {
      breakingClues: 'clue_manifest,clue_nitre_seal',
      gatedClues: '',
      unlockClueId: 'clue_nitre_seal',
      unlockClueTitle: '大食硝石私账封泥',
      unlockClueCategory: '物证',
      unlockClueWard: 'xishi',
      unlockClueSummary:
        '阿罗憾从靴筒里掏出的封泥，印着大食商队的新月纹，是他私贩硝石的账册封印。账册已被人取走，换来一张字条：「十二瓮，走怀远坊暗渠，子初前到。」笔迹刚硬，是行伍里的字。',
      leadWard: 'huaiyuan',
      nextFocus: '追查怀远坊祆祠暗渠：十二瓮猛火油由谁押运、运往何处',
      secretReveal:
        '沉船是假的，十二瓮猛火油从未离开长安。一名金吾卫军官拿着阿罗憾私贩大食硝石的账册上门，逼他伪造损耗单、交出油瓮。油瓮于酉初装上无牌夜舟，从怀远坊祆祠后的暗渠运走。那军官腰间的鱼符是新换的。',
      confession:
        '【翻供】油没沉……是那位军爷拿着小人的硝石私账逼我的！十二瓮全从怀远坊暗渠走了，小人只管装船，别的一概不知啊大人！',
      brokenAttitude: '崩溃求饶',
      brokenSuspicion: 30,
      deflection:
        '阿罗憾连连摆手：「这……这和小人的油瓮有什么相干？大人明鉴！」他额上见汗，却咬死不改口。',
      gatedDeflection: '',
    },
    xieyun: {
      breakingClues: 'clue_pipa_score,clue_tally',
      gatedClues: '',
      unlockClueId: 'clue_longyou_roster',
      unlockClueTitle: '陇右烽燧戍卒名册抄本',
      unlockClueCategory: '档案',
      unlockClueWard: 'pingkang',
      unlockClueSummary:
        '天宝初年陇右某烽燧的戍卒名册抄本，三百人名下尽注「殁」。末尾一行小字补记：「戍主裴，遗孤一，年九岁，寄养长安。」',
      leadWard: 'denglou',
      nextFocus: '裴昭的身世与花萼灯楼：他要的不是告状，是火',
      secretReveal:
        '谢云娘之父是兵部驾部司书令史，天宝三载誊过陇右烽燧的告急军报，兵部侍郎压下不报，三百戍卒尽殁，她父亲事后被灭口。琵琶槽里的签押残页是父亲留下的原件。那半枚焦鱼符的另一半，正是裴昭三日前托她保管的旧符。裴昭是戍主遗孤，两人在平康坊相认后，他说要「让圣人亲眼看见这桩旧案」——她以为他要拦驾告御状，直到今夜才察觉他要的是火。',
      confession:
        '【翻供】我认得裴昭，他不只是听曲的客人。他要的不是告状，是放火……谱子背面是兵部的签押原件，名册我也一并交给大人，只求别让这把火烧掉它们。',
      brokenAttitude: '决然',
      brokenSuspicion: 15,
      deflection: '谢云娘垂眸拨了一下弦：「大人拿这个问我，不如去问教坊司。」语气淡得像窗外的雪。',
      gatedDeflection: '',
    },
    peizhao: {
      breakingClues: 'clue_canal_sluice,clue_longyou_roster',
      gatedClues: 'clue_tally',
      unlockClueId: '',
      unlockClueTitle: '',
      unlockClueCategory: '',
      unlockClueWard: '',
      unlockClueSummary: '',
      leadWard: 'denglou',
      nextFocus: '子正之前截下油瓮：怀远坊暗渠或花萼灯楼水轮，择一布防，然后朱批结案',
      secretReveal:
        '裴昭坦承一切：他是陇右烽燧戍主之子，三百戍卒死于兵部匿报。十二瓮猛火油此刻正沿引水渠运往花萼灯楼水轮底座，子正燃灯时引燃，只焚御前仪仗、不伤百姓，为的是逼圣人当众开诏彻查兵部旧档。他求推事一件事：无论如何，把兵部签押残页送到御前。',
      confession:
        '【翻供】三百人。烽燧上的狼烟烧了三天三夜，兵部的公文压在案底一个字没动。我不伤百姓——子正燃灯时花萼楼的仪仗一烧，圣人就不得不开诏彻查。你要拿我，可以；那卷残页，你得替我送到御前。',
      brokenAttitude: '坦然',
      brokenSuspicion: 100,
      deflection: '裴昭嗤笑一声，把腰间鱼符拍在案上：「靖安司办案就凭这个？」他寸步不让。',
      gatedDeflection:
        '裴昭看也不看那半枚焦符：「金吾卫上下几百人，谁不佩鱼符？没有旁证，你这是在诈我。」',
    },
  },
};

const INITIAL_STATE: JsonObject = {
  shichen: {
    quarterName: '酉正二刻',
    remainingQuarters: 12,
    maxQuarters: 12,
    phase: '华灯初上',
    alertLevel: '暗流',
    currentWard: 'jingansi',
  },
  dossier: {
    currentFocus: '核查西市猛火油失窃与金吾卫铜鱼符残片之关联',
    breakthroughs: 0,
    composure: 100,
    caseClosed: false,
    verdictSummary: '',
  },
  wards: INITIAL_WARDS,
  clues: INITIAL_CLUES,
  suspects: INITIAL_SUSPECTS,
  caseTruth: INITIAL_CASE_TRUTH,
};

const TOOL_PROTOCOL = [
  '本作的权威状态由 <world_state_contract> 约束。每回合先完成状态同步，再写正文——先算，后写。',
  '',
  `1. 勘验：玩家前往某坊查案（或发来「〔勘验｜wardId｜method〕」）时，先调用 resolve_mechanic，mechanicId 为 "${MECHANIC_IDS.investigate}"，params 为 {"wardId": "...", "method": "search" | "archive" | "interrogate_witness"}。玩家准备周全或另辟蹊径时可加 "bonus"（-3..3）。`,
  `2. 质证：玩家出示证物当堂质问嫌犯（或发来「〔质证｜suspectId｜clueId〕」）时，先调用 resolve_mechanic，mechanicId 为 "${MECHANIC_IDS.confront}"，params 为 {"suspectId": "...", "clueId": "..."}。`,
  `3. 结案：玩家指认主谋并部署拦截（或发来「〔结案｜accusedSuspectId｜interceptWardId｜存档/不存档〕」）时，先调用 resolve_mechanic，mechanicId 为 "${MECHANIC_IDS.closeCase}"，params 为 {"accusedSuspectId": "...", "interceptWardId": "...", "preserveLongyouLedger": true/false}。结案只能由玩家发起，不得代为结案。`,
  '4. 机制返回的 statePatch 已由引擎自动落盘，切勿再用 commit_turn_effects 重复提交同一变化。',
  '5. 其余叙事性变化——嫌犯态度的细微改变、案情焦点、坊市备注、经推理而非机制得来的认识——在正文之前调用 commit_turn_effects 提交 stateMerge。',
  '6. 时间只由机制推进：普通问话、赶路、交谈不得改动 shichen 下的任何字段。',
  '7. 叙事必须忠实于机制结果：roll.success、matched、deflection、secretTruthUnlocked、ending 一字不得改写，也不得在机制揭示之前泄露真相。',
  '8. 真相暗箱（caseTruth）对你不可见，也不得臆造；真相只能经由质证结果的 secretTruthUnlocked 与结案结果的 fullTruth 逐层揭开。',
].join('\n');

const ADJUDICATION = [
  '玩家是靖安司推事，上元夜酉正接案，须在子正燃灯之前查明猛火油失窃的真相。',
  '',
  '【公平线索】每一层真相都至少有两条可达的证物路径；嫌犯会撒谎、会隐瞒，但从不胡说，供词里的破绽始终与证物严丝合缝。',
  '【嫌犯守口】口供未被攻破之前，嫌犯坚持原供词，可以闪烁其词、反唇相讥、转移话题，但绝不主动认罪，也不替推事点破关窍。破供之后，按翻供之词说话。',
  '【时辰压力】依 shichen.alertLevel 渲染紧迫感：暗流时从容，警讯时街鼓渐急，告急时望楼朱灯，危殆时满城屏息。每回合点出一次滴漏或望楼信号，不必多。',
  '【心神威仪】dossier.composure 低于 40 时，嫌犯更敢顶撞，推事的笔下会出现迟疑。',
  '【引导而不代劳】回合末留一个可以落手的钩子——一件值得细看的器物、一句话里的停顿、一处尚未勘验的坊市——但不替玩家做决定，不替玩家质证或结案。',
  '【格式】旁白写入 <narration>…</narration>，人物台词写入 <speech char="peizhao|alou|xieyun" emotion="…">…</speech>。每回合二至五段，宁短勿冗。',
].join('\n');

/**
 * The rules engine as a reusable module: the state contract (public + dark box),
 * deterministic tables, the three sandbox mechanics, and the GM protocol that
 * binds narration to their results.
 */
export function buildEngineLayer(): PromptLayerDef {
  return {
    id: ENGINE_LAYER_ID,
    version: SHOWCASE_VERSION,
    title: '靖安司刑名与滴漏检定引擎',
    summary:
      '十二刻铜壶滴漏、五坊勘验、证物质证与暗箱真相的确定性规则引擎：三支沙盒机制（勘验 / 质证 / 结案）、刻名与坊市检索表、公开状态契约与仅沙盒可读的 caseTruth。',
    kind: 'vlayer',
    folder: SHOWCASE_MODULE_FOLDER,
    tags: ['长安十二刻', '规则引擎', '沙盒机制'],
    sections: {
      'changan:tool-protocol': {
        slot: 'preamble',
        title: '靖安司推演协议 · 先算后写',
        content: TOOL_PROTOCOL,
      },
      'changan:adjudication': {
        title: '唐风悬疑裁断守则',
        content: ADJUDICATION,
      },
    },
    triggers: {
      'rule:changan-zizheng-near': {
        channel: 'rule',
        guard: 'state.shichen.remainingQuarters <= 3 && state.dossier.caseClosed == false',
        cue: '子正将至、望楼朱灯齐明',
        content:
          '【子正将至】余刻已不足三刻。每一段旁白都要让人听见铜壶滴水；嫌犯开始察觉推事的焦灼。若玩家仍在犹豫，可借属吏之口提醒：再不朱批结案，便来不及了。',
      },
      'rule:changan-composure-low': {
        channel: 'rule',
        guard: 'state.dossier.composure <= 40',
        cue: '推事心神动摇',
        content:
          '【心神动摇】推事心神威仪已低。嫌犯言语更加放肆，堂下属吏交换眼色；写出推事握笔时的迟疑，但不剥夺玩家的任何选择。',
      },
      'rule:changan-case-closed': {
        channel: 'rule',
        guard: 'state.dossier.caseClosed == true',
        cue: '案已朱批、尘埃落定',
        content:
          '【案已朱批】此案已经结案，dossier.verdictSummary 即为定论。此后只写尾声与余波，不再推进滴漏，不再调用勘验、质证或结案机制。',
      },
    },
    state: {
      fieldsPatch: { ...PUBLIC_FIELDS, caseTruth: CASE_TRUTH_FIELD },
      initialStateMerge: INITIAL_STATE,
    },
    tables: {
      shichen_timeline: SHICHEN_TIMELINE_TABLE,
      ward_investigation_catalog: WARD_INVESTIGATION_CATALOG_TABLE,
    },
    scripts: ENGINE_SCRIPTS,
  };
}
