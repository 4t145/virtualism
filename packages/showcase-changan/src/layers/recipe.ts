import { NARRATIVE_IMMUNITY_LAYER_ID } from '@virtualism/layer-frame';
import { BUILTIN_CAPABILITY_IDS, type JsonObject, type PromptLayerDef } from '@virtualism/shared';
import type { StageArtUris } from './art.ts';
import {
  ALOU_ID,
  CAST_LAYER_ID,
  ENGINE_LAYER_ID,
  PEIZHAO_ID,
  RECIPE_LAYER_ID,
  SHOWCASE_RECIPE_FOLDER,
  SHOWCASE_VERSION,
  WORLD_LAYER_ID,
} from './manifest.ts';
import { buildStageHtml, STAGE_HTML } from './stage-html.ts';

const OPENING_JINGANSI: JsonObject = {
  id: 'opening_jingansi_urgent',
  order: 10,
  title: '酉正急递 · 靖安司开堂',
  segments: [
    {
      kind: 'narration',
      id: 'jingansi-n1',
      markdown:
        '光德坊，靖安司正堂。窗外踏歌声一浪高过一浪，堂上却只听得见四级铜壶的滴水声——浮箭刚刚划过「酉正二刻」。属吏捧着一只漆盘疾步上堂，盘里是半枚烧得焦黑的铜鱼符，和一页被撕去一半的入库簿。',
      closed: true,
    },
    {
      kind: 'narration',
      id: 'jingansi-n2',
      markdown:
        '「西市波斯邸店后巷起火，账房焦灰里扒出来的。」属吏压低声音，「邸店报称十二瓮大食猛火油沉在了渭口，可这页入库簿上写着——封泥完好，入后库。」鱼符的鱼腹上，「左金吾卫」四个字还看得清。',
      closed: true,
    },
    {
      kind: 'speech',
      id: 'jingansi-s1',
      characterId: PEIZHAO_ID,
      attributes: { emotion: 'cold' },
      markdown:
        '靖安司好大的阵仗。西市那把火是我带人扑灭的，推事若有话问，请快些——子正花萼楼燃灯，金吾卫的差事等不得。',
      closed: true,
    },
    {
      kind: 'narration',
      id: 'jingansi-n3',
      markdown:
        '说话的人按刀立在堂下，幞头压得很低，腰间的鱼符铜色崭新。铜壶又滴下一声。离子正，还有十二刻；十二瓮猛火油，此刻不知在长安的哪一条水路上。',
      closed: true,
    },
  ],
};

const OPENING_XISHI: JsonObject = {
  id: 'opening_xishi_rain',
  order: 20,
  title: '微服暗访 · 西市夜雨',
  stateOverrides: {
    shichen: { currentWard: 'xishi' },
    wards: { xishi: { status: '暗访中' } },
    dossier: { currentFocus: '摸清波斯邸店的油瓮去向，再回靖安司开堂' },
  },
  segments: [
    {
      kind: 'narration',
      id: 'xishi-n1',
      markdown:
        '上元夜落了一阵冻雨，西市的灯笼在雨里晕成一团团橘红。你没穿官服，斗笠压得很低，混在看灯的人群里拐进波斯邸店的后巷。火已经扑灭了，雪水混着焦灰淌了一地，空气里有一股辛烈的油味——不是灯油。',
      closed: true,
    },
    {
      kind: 'speech',
      id: 'xishi-s1',
      characterId: ALOU_ID,
      attributes: { emotion: 'nervous' },
      markdown:
        '客官、客官！小店今夜不做生意了——后巷走了水，烧了几捆旧账，晦气得很。您要买香料，明日请早，明日请早！',
      closed: true,
    },
    {
      kind: 'narration',
      id: 'xishi-n2',
      markdown:
        '掌柜一边作揖一边挡在账房门口，指上三枚宝石戒指转个不停。你袖中藏着靖安司转来的半枚焦鱼符和那页入库残页，远处望楼上悬着一盏青灯——酉正二刻，离子正还有十二刻。',
      closed: true,
    },
  ],
};

/**
 * The playable flagship: three showcase modules stacked on the stdlib narrative
 * frame, two openings, and the full-viewport case-board stage.
 */
export function buildRecipeLayer(stageArt?: Readonly<StageArtUris>): PromptLayerDef {
  return {
    id: RECIPE_LAYER_ID,
    version: SHOWCASE_VERSION,
    title: '长安十二刻 · 上元灯劫',
    summary:
      '天宝上元夜，十二瓮猛火油自西市失踪，半枚金吾卫鱼符焦落灰烬。你是靖安司推事，须在子正燃灯之前勘验五坊、当堂质证、朱批结案。十秒上手的唐风悬疑，展示 Virtualism 的模块叠加、沙盒机制、暗箱状态与全屏自定义舞台。',
    kind: 'vrecipe',
    folder: SHOWCASE_RECIPE_FOLDER,
    tags: ['长安十二刻', '唐风悬疑', '经典示例'],
    includes: [NARRATIVE_IMMUNITY_LAYER_ID, ENGINE_LAYER_ID, WORLD_LAYER_ID, CAST_LAYER_ID],
    capabilities: {
      [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
      [BUILTIN_CAPABILITY_IDS.cast]: {
        playerPersona: {
          name: '靖安司推事',
          description:
            '上元夜在靖安司当值的推事，掌勘验、调档、提审之权，持铜壶滴漏计时，须在子正之前朱批结案。',
        },
      },
      [BUILTIN_CAPABILITY_IDS.openings]: {
        items: {
          opening_jingansi_urgent: OPENING_JINGANSI,
          opening_xishi_rain: OPENING_XISHI,
        },
      },
    },
    sandboxUi: {
      mode: 'stage',
      title: '靖安司案牍沙盘',
      html: stageArt !== undefined ? buildStageHtml(stageArt) : STAGE_HTML,
    },
  };
}
