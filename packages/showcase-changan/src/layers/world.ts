import type { LayerTriggerPatch, PromptLayerDef } from '@virtualism/shared';
import { SHOWCASE_MODULE_FOLDER, SHOWCASE_VERSION, WORLD_LAYER_ID } from './manifest.ts';

const PREMISE = [
  '天宝年间，上元夜。长安弛禁三日，金吾不禁，一百零八坊坊门洞开，朱雀大街上灯轮如山，踏歌的人群从明德门一直挤到皇城根下。',
  '子正时分，圣人将登兴庆宫勤政务本楼，御览花萼相辉楼前高十五丈、缀灯五万盏的大灯楼——满城都在等那一刻万灯同燃。',
  '酉正二刻，靖安司接到西市急报：波斯邸店后巷起火，账房焦灰里扒出半枚左金吾卫铜鱼符；邸店报称十二瓮大食猛火油「沉于渭口」，入库簿上却记着「封泥完好，入后库」。',
  '十二瓮猛火油不知去向。离子正，还有十二刻。',
].join('\n');

const STYLE = [
  '文风：凝练克制的唐风白话，重器物细节、坊市声色与公文肌理，不堆砌晦涩古奥辞藻。',
  '- 写物：鱼符的焦痕、封泥的纹样、闸板的油光、琵琶的品柱——让证物自己说话。',
  '- 写声：街鼓、踏歌、胡琴、渠水、铜壶滴漏，以声写时辰，以声写人心。',
  '- 写人：对白短而有锋，身份见于措辞——金吾卫说话像下令，胡商说话带着讨价还价的弯，乐伎说话像弦外之音。',
  '- 公文：靖安司的案牍、市署的文书、望楼的传信，引用时用简短的公文体，与叙事的白话形成肌理对照。',
  '- 节制：不写现代词汇，不写网络腔，不替人物剖白内心；留白处让读者自己去补。',
].join('\n');

function loreTrigger(anchors: readonly string[], cue: string, content: string): LayerTriggerPatch {
  return {
    channel: 'lore',
    anchors: [...anchors],
    cue,
    scanWindowTurns: 3,
    lifecycle: { stickyTurns: 2, cooldownTurns: 1 },
    content,
  };
}

/** Eight retrieval-gated lore cards, one per thread a player can pull on. */
const WORLD_TRIGGERS: Readonly<Record<string, LayerTriggerPatch>> = {
  'lore:changan-xishi-oil': loreTrigger(
    ['西市', '波斯邸店', '猛火油', '胡商', '邸店'],
    '西市波斯邸店与大食猛火油',
    '【西市波斯邸店】西市西北隅，三进院落，前店后库，掌柜阿罗憾是在长安住了二十年的波斯胡商。猛火油产自大食，色黑如漆，遇水不灭，朝廷列为禁物，须市署勘合方可入城。邸店后库的油瓮以大食新月纹封泥封口，每瓮需两人方能抬动。',
  ),
  'lore:changan-pingkang-pipa': loreTrigger(
    ['平康坊', '绛纱阁', '琵琶', '谢云娘', '教坊', '破阵乐'],
    '平康坊绛纱阁与琵琶首座',
    '【平康坊绛纱阁】平康坊北曲，近东市，进士与金吾子弟流连之所。绛纱阁的琵琶首座谢云娘以一曲《秦王破阵乐》名动北里，今夜奉教坊之召入兴庆宫献艺。她那面紫檀琵琶从不离身，说是亡母遗物；阁中假母说，她近来常在半夜调弦。',
  ),
  'lore:changan-huaiyuan-canal': loreTrigger(
    ['怀远坊', '祆祠', '暗渠', '水轮', '引水渠', '夜舟'],
    '怀远坊祆祠与通往兴庆宫的暗渠',
    '【怀远坊祆祠暗渠】怀远坊在西市之南，坊内祆祠供奉圣火，胡人聚居。祠后有一条前朝留下的暗渠，向东接永安渠支流，再经引水渠可直抵兴庆宫龙池——花萼楼下转动灯轮的水轮，用的正是这一脉渠水。暗渠设闸板三道，平日只有祠中老祭司知道如何启闭。',
  ),
  'lore:changan-denglou-machine': loreTrigger(
    ['花萼楼', '花萼相辉楼', '兴庆宫', '大灯', '灯楼', '机括', '灯轮'],
    '兴庆宫花萼灯楼的水轮机括',
    '【花萼灯楼】兴庆宫南垣花萼相辉楼前所立的大灯楼，高十五丈，缀灯五万盏，以楼下水轮带动灯轮旋转，子正由内侍击磬为号，万灯同燃。水轮房在灯楼基座之下，将作监匠人轮值看守；底座若藏引火之物，火起时整座灯楼与楼前御前仪仗都在火口之下。',
  ),
  'lore:changan-tally-curfew': loreTrigger(
    ['铜鱼符', '鱼符', '金吾卫', '街鼓', '宵禁', '旅帅'],
    '铜鱼符、金吾卫与上元弛禁',
    '【鱼符与金吾】唐制，官员佩鱼符以明身份，金吾卫军官的鱼符刻卫名与职级，中剖为两半，一半随身、一半存档，勘合为凭。左金吾卫掌左街巡警，旅帅领百人。平日街鼓八百声后宵禁闭坊，上元三夜弛禁，金吾卫通宵分队巡街——也通宵无人过问金吾卫的行踪。',
  ),
  'lore:changan-longyou-case': loreTrigger(
    ['陇右', '烽燧', '兵部', '旧案', '戍卒', '军报'],
    '陇右烽燧孤军与兵部旧案',
    '【陇右烽燧旧案】天宝初年，陇右边地一座烽燧遭吐蕃围攻，狼烟告急三日不见援兵，戍卒三百尽殁。事后兵部奏报称「烽燧失守，戍卒逃散」，此事遂成定案，无人再提。坊间传言，告急军报其实早已送达兵部，是被人压在了案底。',
  ),
  'lore:changan-watchtower-archive': loreTrigger(
    ['望楼', '传信', '靖安司', '架阁库', '旗语', '急递'],
    '靖安司望楼传信与架阁库',
    '【望楼与架阁库】靖安司设于光德坊，在全城诸坊望楼之上以灯、旗、鼓传信，一刻之内可通达长安东西。司中架阁库收藏诸坊户籍、市署文书、水渠图籍与每夜的望楼传信簿，书吏昼夜轮值，调阅须推事亲笔签押。',
  ),
  'lore:changan-water-clock': loreTrigger(
    ['铜壶', '滴漏', '子正', '燃灯', '刻', '时辰'],
    '铜壶滴漏与子正燃灯大典',
    '【铜壶滴漏】靖安司正堂置四级铜壶，浮箭刻十二刻，自酉正二刻起算，箭没则子正至。子正燃灯是上元夜的最高潮：内侍击磬三声，花萼楼万灯同燃，圣驾临楼，百官山呼。此刻之前的每一刻，都在铜壶里一滴一滴地漏走。',
  ),
};

/**
 * Atmosphere and lore as a reusable module: premise, prose register, and eight
 * Tier-2 retrieval cards. Carries no state and no tools, so it can be stacked
 * under any Chang'an work.
 */
export function buildWorldLayer(): PromptLayerDef {
  return {
    id: WORLD_LAYER_ID,
    version: SHOWCASE_VERSION,
    title: '上元长安五坊风物与暗线卷',
    summary:
      '天宝上元夜的长安：西市胡商、平康琵琶、怀远暗渠、花萼灯楼、金吾鱼符、陇右旧案、靖安望楼与铜壶滴漏——八张按需检索的风物卡与一套凝练克制的唐风文风。',
    kind: 'vlayer',
    folder: SHOWCASE_MODULE_FOLDER,
    tags: ['长安十二刻', '世界观', '唐风'],
    sections: {
      'changan:premise': {
        title: '上元夜 · 案发',
        content: PREMISE,
      },
      'changan:style': {
        slot: 'preamble',
        title: '文风 · 唐风白话',
        content: STYLE,
      },
    },
    triggers: WORLD_TRIGGERS,
  };
}
