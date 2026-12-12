import type { JsonObject } from '@virtualism/shared';
import type { WardId } from '../manifest.ts';

/**
 * Water-clock ladder keyed by `remainingQuarters` (as a string, because table
 * keys are JSON object keys). Steps run half a 时辰-quarter pair each until the
 * last hour, where they tighten to single 刻 so the final approach to 子正
 * physically shortens on the bronze bar.
 */
const SHICHEN_QUARTERS: Readonly<Record<string, JsonObject>> = {
  '12': {
    quarterName: '酉正二刻',
    phase: '华灯初上',
    alertLevel: '暗流',
    drum: '承天门街鼓八百声歇，诸坊望楼悬青灯一盏：上元弛禁，坊门洞开。',
  },
  '11': {
    quarterName: '戌初初刻',
    phase: '华灯初上',
    alertLevel: '暗流',
    drum: '望楼青灯未改。朱雀大街上灯轮初转，踏歌声自南而北。',
  },
  '10': {
    quarterName: '戌初二刻',
    phase: '万人空巷',
    alertLevel: '暗流',
    drum: '光德坊望楼以旗语传「西市有异，静候」。',
  },
  '9': {
    quarterName: '戌正初刻',
    phase: '万人空巷',
    alertLevel: '暗流',
    drum: '诸坊望楼加悬白灯：游人已满，金吾卫分队入坊弹压。',
  },
  '8': {
    quarterName: '戌正二刻',
    phase: '踏歌连袂',
    alertLevel: '警讯',
    drum: '西城望楼白灯转为双灯：西市一带人潮拥塞，渠上舟楫往来不绝。',
  },
  '7': {
    quarterName: '亥初初刻',
    phase: '踏歌连袂',
    alertLevel: '警讯',
    drum: '靖安司望楼升朱旗一面：诸坊传信改走急递。',
  },
  '6': {
    quarterName: '亥初二刻',
    phase: '金吾不禁',
    alertLevel: '警讯',
    drum: '兴庆宫方向鼓三通：花萼楼前仪仗开始列队。',
  },
  '5': {
    quarterName: '亥正初刻',
    phase: '金吾不禁',
    alertLevel: '警讯',
    drum: '东城望楼双灯常明。教坊乐伎陆续入宫，平康坊车马一空。',
  },
  '4': {
    quarterName: '亥正二刻',
    phase: '子夜将临',
    alertLevel: '告急',
    drum: '靖安司望楼朱旗换作朱灯：大案在即，诸坊不得擅离。',
  },
  '3': {
    quarterName: '子初初刻',
    phase: '子夜将临',
    alertLevel: '告急',
    drum: '花萼楼下水轮试转，灯楼第一层灯火次第点亮。',
  },
  '2': {
    quarterName: '子初二刻',
    phase: '灯楼启钥',
    alertLevel: '告急',
    drum: '兴庆宫鼓五通：圣驾将登勤政务本楼观灯。',
  },
  '1': {
    quarterName: '子初三刻',
    phase: '燃灯在即',
    alertLevel: '危殆',
    drum: '全城望楼朱灯齐明。铜壶最后一筹浮箭将没。',
  },
  '0': {
    quarterName: '子正初刻',
    phase: '子正燃灯',
    alertLevel: '危殆',
    drum: '子正钟鸣。花萼相辉楼万灯同燃——此刻之后，一切已成定局。',
  },
};

export const SHICHEN_TIMELINE_TABLE: JsonObject = {
  maxQuarters: 12,
  quarters: SHICHEN_QUARTERS,
};

/**
 * Per-ward discovery catalog read by `shichen_investigate`.
 *
 * Every ward yields its physical clue whether the 2d6 check passes or not: a
 * failed roll costs composure and leaves the clue unverified, but never strands
 * the player without the evidence the case needs. The roll shapes texture, not
 * solvability.
 */
const WARD_CATALOG: Readonly<Record<WardId, JsonObject>> = {
  jingansi: {
    name: '靖安司正堂',
    favoredMethod: 'archive',
    difficulty: 7,
    clueId: 'clue_watchtower_log',
    clue: {
      title: '光德坊望楼传信簿',
      category: '档案',
      summary:
        '望楼值夜簿记：酉初，西南怀远坊一带见无牌夜舟三点灯影，沿暗渠向东而去，未报坊正。记录人在旁注了一句：「舟吃水甚深，不似载灯。」',
    },
    methods: {
      search: '你翻检正堂案头新到的急递，在一叠被压住的望楼回报里抽出一页值夜簿。',
      archive: '架阁库的书吏举着烛台领你穿过一排排卷柜，今夜各坊望楼的传信簿刚刚归档，墨迹未干。',
      interrogate_witness:
        '你叫来今夜在光德坊望楼值守的老卒。他搓着冻红的手，说酉初看见几点灯影贴着水面往东去了。',
    },
    successNote: '记录清晰，时辰、方位、舟数一一对得上。',
    partialNote: '值夜簿被茶水洇了一角，只辨得出「怀远」「东去」几个字，你为此多费了些心神。',
    statusSuccess: '已勘·得望楼簿',
    statusPartial: '已勘·簿册残损',
  },
  xishi: {
    name: '西市波斯邸店',
    favoredMethod: 'search',
    difficulty: 7,
    clueId: 'clue_loss_slip',
    clue: {
      title: '市署存档沉船损耗单',
      category: '文书',
      summary:
        '纸是去年的旧麻纸，墨色却新得发亮；「十二瓮尽没渭口」一行写得极工整，唯独押署处「阿罗憾」三字笔锋迟滞，像是被人按着手写的。',
    },
    methods: {
      search:
        '后巷的火已扑灭，雪水混着焦灰淌了一地。你踩着湿木板进了账房，在烧剩的箱笼底下摸到一只油纸包。',
      archive: '西市署的录事被你从灯会上叫回来，不情不愿地翻出波斯邸店上月报来的损耗文书。',
      interrogate_witness:
        '邸店隔壁卖胡饼的老妪说，昨夜见几个穿短褐的汉子把一瓮瓮东西往后巷的板车上抬，「沉得很，抬一瓮要两个人」。',
    },
    successNote: '你注意到纸与墨的年份对不上——这张单子是新近补写的。',
    partialNote: '账房里烟气未散，你被呛得直咳，只匆匆带走了那张单子，没来得及细看。',
    statusSuccess: '已勘·损耗单可疑',
    statusPartial: '已勘·匆匆一瞥',
  },
  pingkang: {
    name: '平康坊绛纱阁',
    favoredMethod: 'interrogate_witness',
    difficulty: 8,
    clueId: 'clue_pipa_score',
    clue: {
      title: '《秦王破阵乐》工尺谱',
      category: '物证',
      summary:
        '藏在谢云娘琵琶槽内的一卷工尺谱，纸厚得反常。迎着灯细看，背面另裱着一层：是一纸兵部公文的签押残页，朱印残存「兵部」二字与天宝三载的年号。',
    },
    methods: {
      search:
        '绛纱阁的姑娘们都去了灯会，阁中只剩一盏孤灯。谢云娘的琵琶倚在屏风后，弦上落着一层薄灰——今夜她带走的是另一面。',
      archive: '你调来教坊司今夜的献艺名册：谢云娘献《破阵乐》，曲谱由她「自备」，并非教坊所发。',
      interrogate_witness:
        '绛纱阁的假母捏着帕子说，云娘这些日子总在半夜调弦，「弹的不是曲子，像是在拆琵琶」。',
    },
    successNote: '你在琵琶槽的暗格里摸到了那卷谱子，背面的朱印清清楚楚。',
    partialNote: '假母不肯让你动云娘的东西，你费了一番口舌才拿到谱子，背面的朱印只看了个大概。',
    statusSuccess: '已勘·得工尺谱',
    statusPartial: '已勘·几经周折',
  },
  huaiyuan: {
    name: '怀远坊祆祠暗渠',
    favoredMethod: 'search',
    difficulty: 8,
    clueId: 'clue_canal_sluice',
    clue: {
      title: '暗渠闸板新油痕',
      category: '物证',
      summary:
        '祆祠后暗渠的第三道闸板新近被人撬起又复位，木缝里渗着黑亮的油泥，辛烈刺鼻，正是猛火油。闸边泥地上留着半个军靴铁掌印，靴钉排布是金吾卫的制式。',
    },
    methods: {
      search:
        '祆祠的圣火在铜盆里静静燃着。你绕到祠后，提灯照向暗渠的闸口，水面浮着一层彩虹般的油膜。',
      archive: '你查到怀远坊的水渠图籍：这条暗渠向东接永安渠支流，一路可通兴庆宫龙池的引水口。',
      interrogate_witness:
        '守祠的祆教老祭司低声说，酉初有一队人从暗渠撑船出去，领头的「腰间挂着铜鱼，走路像当兵的」。',
    },
    successNote: '油痕、靴印、闸板的新撬痕，三样东西指向同一件事：油瓮是从这里走水路运出去的。',
    partialNote: '渠边湿滑，你一脚踩进冰水里，好不容易才看清闸板上的油痕。',
    statusSuccess: '已勘·暗渠油痕',
    statusPartial: '已勘·险些失足',
  },
  denglou: {
    name: '兴庆宫花萼灯楼',
    favoredMethod: 'search',
    difficulty: 9,
    clueId: 'clue_lamp_wheel',
    clue: {
      title: '灯楼水轮底座夹层',
      category: '物证',
      summary:
        '花萼灯楼下转灯的水轮底座里，新钉了十二个木架，尺寸恰好卡住油瓮，此刻却还空着；一截浸过油的麻绳沿木架一路引到轮轴旁。油瓮还没到——或者正在路上。',
    },
    methods: {
      search: '灯楼高十五丈，满缀五万盏灯。你借口查验灯油，钻进了楼下转动灯轮的水轮房。',
      archive: '将作监的匠人名册上，三日前多了一队「修缮水轮」的匠人，领工画押的是金吾卫的人。',
      interrogate_witness:
        '水轮房的老匠人说，前几日有金吾卫的人来「加固底座」，不许匠人靠近，「钉木架的声音响了一整夜」。',
    },
    successNote: '木架的尺寸、引火麻绳的走向，一切都对上了：这里就是火劫的终点。',
    partialNote: '宫门禁卫盘问了你许久，你只来得及匆匆看一眼水轮底座。',
    statusSuccess: '已勘·水轮夹层',
    statusPartial: '已勘·禁卫盘查',
  },
};

export const WARD_INVESTIGATION_CATALOG_TABLE: JsonObject = {
  methodLabels: {
    search: '搜检物证',
    archive: '调阅坊籍',
    interrogate_witness: '询问证人',
  },
  wards: WARD_CATALOG,
};
