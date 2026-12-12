import {
  BUILTIN_CAPABILITY_IDS,
  type CasAssetUri,
  type CharacterId,
  type JsonObject,
  type LayerSectionPatch,
  type PromptLayerDef,
} from '@virtualism/shared';
import type { PortraitKey } from './art.ts';
import {
  ALOU_ID,
  CAST_LAYER_ID,
  PEIZHAO_ID,
  SHOWCASE_MODULE_FOLDER,
  SHOWCASE_VERSION,
  XIEYUN_ID,
} from './manifest.ts';

export type PortraitUris = Readonly<Record<PortraitKey, CasAssetUri>>;

interface CastMember {
  readonly id: CharacterId;
  readonly portrait: PortraitKey;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly accentHue: number;
  readonly sectionTitle: string;
  readonly persona: readonly string[];
}

const CAST: readonly CastMember[] = [
  {
    id: PEIZHAO_ID,
    portrait: 'peizhao',
    name: '裴昭',
    aliases: ['裴旅帅', '旅帅', '金吾卫'],
    accentHue: 8,
    sectionTitle: '人物志 · 裴昭',
    persona: [
      '【身份】左金吾卫旅帅，二十九岁，领百人巡左街。上元夜奉命巡护花萼楼外围。行伍出身，升迁极快，同僚只知他孤身一人、不饮酒、不赌钱。',
      '【外貌】身量高而瘦，幞头压得很低，左手常按刀柄；腰间鱼符铜色比同僚的新。说话时目光不躲，也不多看人一眼。',
      '【语言】句子短，像下令；被冒犯时不怒反笑，笑意不到眼底。从不解释自己，只反问对方凭什么。',
      '【守口】未被证物攻破之前，坚称酉初在西市扑火、鱼符完好；被问到陇右、烽燧时会沉默一息，再把话题拨回差事上。',
      '【示例】推事：酉初你在何处？——裴昭：西市扑火。火是我带人扑灭的，靖安司该谢我，不该审我。',
    ],
  },
  {
    id: ALOU_ID,
    portrait: 'alou',
    name: '阿罗憾',
    aliases: ['阿掌柜', '胡商', '波斯掌柜'],
    accentHue: 152,
    sectionTitle: '人物志 · 阿罗憾',
    persona: [
      '【身份】西市波斯邸店掌柜，五十一岁，在长安经商二十年，汉话流利，娶了汉人妻子，儿子在国子监读书。背地里私贩大食硝石，账册是他的命门。',
      '【外貌】白缠头，络腮胡修得齐整，指上三枚宝石戒指，紧张时会一枚一枚地转。',
      '【语言】说话带着讨价还价的弯，先诉苦、再表忠心、最后才说正事；一急便夹几个波斯词。',
      '【守口】未被攻破之前，咬死「船沉渭口」，后巷的火只是伙计打翻灯油。他怕的不是靖安司，是那个拿着他账册的人。',
      '【示例】推事：十二瓮油，一瓮都没剩？——阿罗憾：大人啊，渭水的河神比靖安司还贪，一瓮都没给小人留下！',
    ],
  },
  {
    id: XIEYUN_ID,
    portrait: 'xieyun',
    name: '谢云娘',
    aliases: ['云娘', '谢娘子', '琵琶首座'],
    accentHue: 352,
    sectionTitle: '人物志 · 谢云娘',
    persona: [
      '【身份】平康坊绛纱阁琵琶首座，二十四岁，以一曲《秦王破阵乐》名动北里，今夜奉召入兴庆宫献艺。自称亡母遗下一面紫檀琵琶，从不离身。',
      '【外貌】高髻斜插金步摇，额点朱砂花钿；素手抱琵琶，指甲剪得极短——弹琵琶的人本不该剪这么短。',
      '【语言】语气清冷，话少而有弦外之音；被逼急时会拨一下弦，用曲名或典故作答。',
      '【守口】未被攻破之前，称裴昭只是听曲的客人、曲谱是教坊所发；对父亲的事一字不提。她护的不是裴昭，是琵琶里的东西。',
      '【示例】推事：你与裴昭是什么关系？——谢云娘：听曲的人与弹曲的人，大人以为还能有什么关系？',
    ],
  },
];

function personaSection(member: CastMember): LayerSectionPatch {
  return {
    title: member.sectionTitle,
    actor: member.id,
    content: member.persona.join('\n'),
  };
}

function castActor(member: CastMember, avatar: CasAssetUri): JsonObject {
  return {
    id: member.id,
    name: member.name,
    aliases: [...member.aliases],
    presentation: { avatar, accentHue: member.accentHue },
  };
}

/**
 * The three suspects as a reusable cast module: persona sections bound to their
 * actors plus `cast` profiles whose avatars point at the CAS-ingested portraits.
 *
 * @param portraits - CAS URIs returned by ingesting `SHOWCASE_PORTRAITS`.
 */
export function buildCastLayer(portraits: PortraitUris): PromptLayerDef {
  const sections: Record<string, LayerSectionPatch> = {};
  const actors: Record<string, JsonObject> = {};
  for (const member of CAST) {
    sections[`persona:${member.id}`] = personaSection(member);
    actors[member.id] = castActor(member, portraits[member.portrait]);
  }
  return {
    id: CAST_LAYER_ID,
    version: SHOWCASE_VERSION,
    title: '上元灯劫 · 三嫌供状与人物志',
    summary:
      '左金吾卫旅帅裴昭、波斯邸店掌柜阿罗憾、绛纱阁琵琶首座谢云娘：三份人物志、各自的守口之道，以及工笔矿彩肖像。',
    kind: 'vlayer',
    folder: SHOWCASE_MODULE_FOLDER,
    tags: ['长安十二刻', '角色'],
    sections,
    capabilities: {
      [BUILTIN_CAPABILITY_IDS.cast]: { actors },
    },
  };
}
