import type { SandboxMechanicScriptDef } from '@virtualism/shared';
import { MECHANIC_IDS } from '../manifest.ts';

/*
 * Sandbox mechanic sources.
 *
 * Each body runs inside the `node:vm` worker as `async function (ctx, args)`,
 * where `ctx.state` is the full world state *including* the secret `caseTruth`
 * subtree, while the narrator and the stage only ever see the public projection.
 * That asymmetry is the whole point of the dark box: adjudication reads the
 * truth, and only the fragments a script chooses to return ever leave it.
 *
 * Conventions shared by all three bodies:
 * - Scripts never write `caseTruth`; `statePatch` touches public fields only.
 * - Every refusal returns `ok: false` with a machine `reason` and a narratable
 *   `message`, so the narrator can stay in-fiction instead of surfacing errors.
 * - Bodies avoid template literals and backslashes so they can live verbatim
 *   inside TS template strings.
 */

const INVESTIGATE_CODE = `
var s = ctx.state;
var sh = s.shichen || {};
var dossier = s.dossier || {};
if (dossier.caseClosed === true) {
  return { ok: false, reason: 'case_closed', message: '此案已朱批结案，案牍封存，不再勘验。' };
}
var remaining = typeof sh.remainingQuarters === 'number' ? sh.remainingQuarters : 0;
if (remaining <= 0) {
  return { ok: false, reason: 'time_exhausted', message: '铜壶滴漏已尽，子正已至——再无余刻可供勘验，唯有立即结案。' };
}
var catalogTable = ctx.tables.ward_investigation_catalog || {};
var catalog = catalogTable.wards || {};
var labels = catalogTable.methodLabels || {};
var wards = s.wards || {};
var wardId = String(args.wardId || sh.currentWard || '');
var entry = Object.hasOwn(catalog, wardId) ? catalog[wardId] : undefined;
if (entry === undefined || !Object.hasOwn(wards, wardId)) {
  return { ok: false, reason: 'unknown_ward', message: '长安一百零八坊，此案只牵涉五处。', knownWards: Object.keys(catalog) };
}
var method = args.method === 'archive' || args.method === 'interrogate_witness' ? args.method : 'search';
var rawBonus = typeof args.bonus === 'number' && isFinite(args.bonus) ? Math.trunc(args.bonus) : 0;
var bonus = Math.max(-3, Math.min(3, rawBonus));
var favoredBonus = entry.favoredMethod === method ? 1 : 0;
var roll = ctx.dice.roll('2d6');
var total = roll.total + bonus + favoredBonus;
var success = total >= entry.difficulty;

var nextRemaining = Math.max(0, remaining - 1);
var quarters = (ctx.tables.shichen_timeline || {}).quarters || {};
var slot = quarters[String(nextRemaining)] || {};
var clues = s.clues || {};
var repeatVisit = Object.hasOwn(clues, entry.clueId);
var composure = typeof dossier.composure === 'number' ? dossier.composure : 100;

var patch = {
  shichen: {
    remainingQuarters: nextRemaining,
    quarterName: slot.quarterName,
    phase: slot.phase,
    alertLevel: slot.alertLevel,
    currentWard: wardId
  },
  wards: {}
};
patch.wards[wardId] = {
  inspected: true,
  status: success ? entry.statusSuccess : entry.statusPartial,
  note: repeatVisit ? '再访：只得些零碎旁证。' : (success ? entry.successNote : entry.partialNote)
};
var unlocked = null;
if (!repeatVisit) {
  unlocked = {
    id: entry.clueId,
    title: entry.clue.title,
    category: entry.clue.category,
    sourceWard: wardId,
    summary: entry.clue.summary,
    verified: success
  };
  patch.clues = {};
  patch.clues[entry.clueId] = {
    title: unlocked.title,
    category: unlocked.category,
    sourceWard: wardId,
    summary: unlocked.summary,
    verified: success
  };
}
if (!success) {
  patch.dossier = { composure: Math.max(0, composure - 5) };
}

var warning = nextRemaining === 0
  ? '滴漏已尽！子正钟鸣，灯楼万灯同燃——必须立刻结案。'
  : (nextRemaining <= 3 ? '只剩 ' + nextRemaining + ' 刻！子正将至，再不收网便来不及了。' : '尚余 ' + nextRemaining + ' 刻。');

return {
  ok: true,
  wardId: wardId,
  wardName: entry.name,
  method: method,
  methodLabel: labels[method] || method,
  roll: {
    dice: '2d6',
    rolls: roll.rolls,
    bonus: bonus,
    favoredMethodBonus: favoredBonus,
    total: total,
    target: entry.difficulty,
    success: success
  },
  scene: entry.methods[method],
  outcome: repeatVisit ? '此处先前已勘验过，证物早已入匣，此番只是多耗了一刻。' : (success ? entry.successNote : entry.partialNote),
  repeatVisit: repeatVisit,
  clue: unlocked,
  time: {
    quarterName: slot.quarterName || '',
    phase: slot.phase || '',
    alertLevel: slot.alertLevel || '',
    remainingQuarters: nextRemaining,
    drum: slot.drum || '',
    warning: warning
  },
  statePatch: patch
};
`;

const CONFRONT_CODE = `
var s = ctx.state;
var sh = s.shichen || {};
var dossier = s.dossier || {};
if (dossier.caseClosed === true) {
  return { ok: false, reason: 'case_closed', message: '此案已朱批结案，嫌犯皆已收押或释放。' };
}
var remaining = typeof sh.remainingQuarters === 'number' ? sh.remainingQuarters : 0;
if (remaining <= 0) {
  return { ok: false, reason: 'time_exhausted', message: '子正已至，堂审再无余刻，唯有立即结案。' };
}
var suspects = s.suspects || {};
var suspectId = String(args.suspectId || '');
var suspect = Object.hasOwn(suspects, suspectId) ? suspects[suspectId] : undefined;
if (suspect === undefined) {
  return { ok: false, reason: 'unknown_suspect', message: '堂下并无此人。', knownSuspects: Object.keys(suspects) };
}
var clues = s.clues || {};
var clueId = String(args.clueId || '');
var clue = Object.hasOwn(clues, clueId) ? clues[clueId] : undefined;
if (clue === undefined) {
  return { ok: false, reason: 'clue_not_in_hand', message: '证物匣中并无此物，空口无凭，不足以质证。', cluesInHand: Object.keys(clues) };
}
if (suspect.contradictionBroken === true) {
  return {
    ok: true,
    matched: false,
    alreadyBroken: true,
    suspectId: suspectId,
    suspectName: suspect.name,
    message: suspect.name + '的口供早已攻破，翻供之词俱在案上，无需再质。'
  };
}

var truth = s.caseTruth || {};
var table = truth.contradictions || {};
var row = Object.hasOwn(table, suspectId) ? table[suspectId] : {};
function splitList(raw) {
  return String(raw || '').split(',').map(function (item) { return item.trim(); }).filter(function (item) { return item.length > 0; });
}
var breakthroughs = typeof dossier.breakthroughs === 'number' ? dossier.breakthroughs : 0;
var composure = typeof dossier.composure === 'number' ? dossier.composure : 100;
var direct = splitList(row.breakingClues).indexOf(clueId) !== -1;
var gated = splitList(row.gatedClues).indexOf(clueId) !== -1;
var matched = direct || (gated && breakthroughs >= 1);
var wards = s.wards || {};

if (matched) {
  var patch = {
    suspects: {},
    clues: {},
    dossier: {
      breakthroughs: breakthroughs + 1,
      composure: Math.min(100, composure + 5),
      currentFocus: row.nextFocus || dossier.currentFocus || ''
    }
  };
  patch.suspects[suspectId] = {
    contradictionBroken: true,
    attitude: row.brokenAttitude || suspect.attitude,
    suspicion: typeof row.brokenSuspicion === 'number' ? row.brokenSuspicion : suspect.suspicion,
    statement: row.confession || suspect.statement
  };
  patch.clues[clueId] = { verified: true };
  var unlocked = null;
  var unlockId = String(row.unlockClueId || '');
  if (unlockId.length > 0 && !Object.hasOwn(clues, unlockId)) {
    unlocked = {
      id: unlockId,
      title: row.unlockClueTitle,
      category: row.unlockClueCategory,
      sourceWard: row.unlockClueWard,
      summary: row.unlockClueSummary,
      verified: true
    };
    patch.clues[unlockId] = {
      title: unlocked.title,
      category: unlocked.category,
      sourceWard: unlocked.sourceWard,
      summary: unlocked.summary,
      verified: true
    };
  }
  var leadWard = String(row.leadWard || '');
  var lead = null;
  if (leadWard.length > 0 && Object.hasOwn(wards, leadWard)) {
    lead = { wardId: leadWard, wardName: wards[leadWard].name };
    if (wards[leadWard].inspected !== true) {
      patch.wards = {};
      patch.wards[leadWard] = { status: '新线索指向此处' };
    }
  }
  return {
    ok: true,
    matched: true,
    suspectId: suspectId,
    suspectName: suspect.name,
    clueId: clueId,
    clueTitle: clue.title,
    secretTruthUnlocked: row.secretReveal || '',
    unlockedClue: unlocked,
    lead: lead,
    breakthroughs: breakthroughs + 1,
    narratorDirective: '以' + suspect.name + '的神情崩解为高潮：先写证物落案的声响与对方的反应，再让其以翻供之词吐露 secretTruthUnlocked 中的真相，不得多泄露未揭示的部分。',
    statePatch: patch
  };
}

var nextRemaining = Math.max(0, remaining - 1);
var quarters = (ctx.tables.shichen_timeline || {}).quarters || {};
var slot = quarters[String(nextRemaining)] || {};
var gatedWithoutPrior = gated && breakthroughs < 1;
return {
  ok: true,
  matched: false,
  suspectId: suspectId,
  suspectName: suspect.name,
  clueId: clueId,
  clueTitle: clue.title,
  deflection: gatedWithoutPrior ? (row.gatedDeflection || row.deflection || '') : (row.deflection || ''),
  hint: gatedWithoutPrior ? '此证物单独拿出来分量不够——先从旁人口中撬开一道缝，再来质证。' : '这件证物戳不中此人的谎话，换个人或换件证物试试。',
  cost: { quarters: 1, composure: -10 },
  time: {
    quarterName: slot.quarterName || '',
    phase: slot.phase || '',
    alertLevel: slot.alertLevel || '',
    remainingQuarters: nextRemaining,
    drum: slot.drum || ''
  },
  statePatch: {
    shichen: {
      remainingQuarters: nextRemaining,
      quarterName: slot.quarterName,
      phase: slot.phase,
      alertLevel: slot.alertLevel
    },
    dossier: { composure: Math.max(0, composure - 10) }
  }
};
`;

const CLOSE_CASE_CODE = `
var s = ctx.state;
var sh = s.shichen || {};
var dossier = s.dossier || {};
if (dossier.caseClosed === true) {
  return { ok: false, reason: 'already_closed', message: '此案已经朱批结案：' + (dossier.verdictSummary || '') };
}
var suspects = s.suspects || {};
var wards = s.wards || {};
var clues = s.clues || {};
var accusedId = String(args.accusedSuspectId || '');
var interceptId = String(args.interceptWardId || '');
if (!Object.hasOwn(suspects, accusedId)) {
  return { ok: false, reason: 'unknown_suspect', message: '朱批须指认堂下嫌犯之一。', knownSuspects: Object.keys(suspects) };
}
if (!Object.hasOwn(wards, interceptId)) {
  return { ok: false, reason: 'unknown_ward', message: '拦截须部署在此案牵涉的五处坊市之一。', knownWards: Object.keys(wards) };
}
var preserve = args.preserveLongyouLedger === true;
var truth = s.caseTruth || {};
var remaining = typeof sh.remainingQuarters === 'number' ? sh.remainingQuarters : 0;
var breakthroughs = typeof dossier.breakthroughs === 'number' ? dossier.breakthroughs : 0;
var culpritRight = accusedId === truth.culpritId;
var interceptRight = interceptId === truth.targetWard || interceptId === truth.cacheWard;
var ledgerInHand = Object.hasOwn(clues, 'clue_longyou_roster') || Object.hasOwn(clues, 'clue_pipa_score');
var accusedName = suspects[accusedId].name;
var interceptName = wards[interceptId].name;
var culprit = Object.hasOwn(suspects, String(truth.culpritId)) ? suspects[String(truth.culpritId)] : { name: '真凶' };

var reasons = [];
reasons.push(culpritRight ? '指认无误：' + accusedName + '正是主谋。' : '指认有误：' + accusedName + '并非主谋。');
reasons.push(interceptRight ? '拦截得当：' + interceptName + '正在油瓮的去路上。' : '拦截落空：' + interceptName + '不在油瓮的去路上。');
reasons.push('已破口供 ' + breakthroughs + ' 份，尚余 ' + remaining + ' 刻。');
if (preserve) {
  reasons.push(ledgerInHand ? '兵部签押残页与陇右名册在手，可随案呈送御前。' : '有心保全旧案，可惜手中并无兵部旧档的实据。');
}

var ending;
if (remaining <= 0) {
  ending = {
    id: 'kuhe',
    title: '滴漏尽涸·错失良机',
    phase: '子正燃灯',
    alertLevel: '危殆',
    epilogue: '铜壶最后一筹浮箭没入水中时，靖安司的朱批还压在案上。子正钟鸣，花萼楼下火光冲天而起，御前仪仗化作一片赤红。圣驾无恙，满城却只记得那夜的火——至于谁点的火、为何点火，再无人追问。',
    verdict: '子正已至，' + culprit.name + '的火劫如期而发，靖安司错失良机。'
  };
} else if (culpritRight && interceptRight && preserve && ledgerInHand && breakthroughs >= 2) {
  ending = {
    id: 'mingjing',
    title: '明镜高悬·灯楼无恙且陇右沉冤得雪',
    phase: '万灯无恙',
    alertLevel: '尘埃落定',
    epilogue: '金吾卫的灯笼在' + interceptName + '外围成一圈，十二瓮猛火油原封未动地被抬上岸。子正钟鸣，花萼楼万灯同燃，照得半座长安如同白昼。裴昭被押过朱雀大街时没有回头。三日后，一卷兵部签押残页与三百个名字一同呈上御案，圣人沉默良久，下诏重开天宝三载陇右烽燧一案。',
    verdict: '裴昭伏法，' + interceptName + '截获油瓮十二；兵部签押残页随陇右名册呈送御前，旧案重开。'
  };
} else if (culpritRight && interceptRight) {
  ending = {
    id: 'wanlan',
    title: '力挽狂澜·止住火劫而旧案留憾',
    phase: '万灯无恙',
    alertLevel: '尘埃落定',
    epilogue: '油瓮在' + interceptName + '被截下，子正的灯火如期点亮，圣驾在楼上看了一夜的灯。裴昭被收押，供状里那三百个名字却没有写进结案文书——兵部来人取走了卷宗，说是「另案处置」。雪落了一夜，把一切都盖住了。',
    verdict: '裴昭收押，' + interceptName + '截获油瓮；然兵部旧档未能随案呈上，陇右旧案仍沉案底。'
  };
} else {
  ending = {
    id: 'tizui',
    title: '急拿替罪·子正灯楼惊变',
    phase: '灯楼惊变',
    alertLevel: '危殆',
    epilogue: (culpritRight ? '你拿下了裴昭，却把人手布在了' + interceptName + '——' : accusedName + '被锁拿下狱，满城称快；') + '子正钟鸣时，花萼楼下的水轮房里腾起一道火舌，御前仪仗在万人惊呼声中烧成一片。真相在火光里一闪而过，又沉入了更深的黑暗。',
    verdict: (culpritRight ? '指认裴昭无误而拦截落空' : '错拿' + accusedName + '顶罪') + '，子正花萼楼下火起，仪仗焚毁。'
  };
}

var suspectPatch = {};
suspectPatch[accusedId] = { attitude: culpritRight ? '伏法' : '蒙冤下狱' };
return {
  ok: true,
  ending: { id: ending.id, title: ending.title, epilogue: ending.epilogue },
  verdictSummary: ending.title + ' —— ' + ending.verdict,
  reasons: reasons,
  fullTruth: {
    culpritName: culprit.name,
    motive: truth.motive || '',
    conspiracy: truth.conspiracy || '',
    ledgerTruth: truth.ledgerTruth || ''
  },
  narratorDirective: '以结局标题为题眼写一段收束全案的尾声：先写子正时分的城与灯，再以 fullTruth 揭开全部真相，最后落在 ending.epilogue 的意象上。',
  statePatch: {
    dossier: { caseClosed: true, verdictSummary: ending.title + ' —— ' + ending.verdict },
    shichen: { phase: ending.phase, alertLevel: ending.alertLevel },
    suspects: suspectPatch
  }
};
`;

export const ENGINE_SCRIPTS: Readonly<Record<string, SandboxMechanicScriptDef>> = {
  [MECHANIC_IDS.investigate]: {
    id: MECHANIC_IDS.investigate,
    description:
      '勘验坊市：推进铜壶滴漏一刻，2d6 检定，取得该坊物证。参数 { wardId, method?: "search" | "archive" | "interrogate_witness", bonus?: -3..3 }。',
    code: INVESTIGATE_CODE,
  },
  [MECHANIC_IDS.confront]: {
    id: MECHANIC_IDS.confront,
    description:
      '当堂质证：以证物比对暗箱真相，戳破嫌犯谎言则解锁秘密线索；不中则耗一刻、心神 -10。参数 { suspectId, clueId }。',
    code: CONFRONT_CODE,
  },
  [MECHANIC_IDS.closeCase]: {
    id: MECHANIC_IDS.closeCase,
    description:
      '朱批结案：指认主谋并部署拦截，依暗箱真相、余刻与已破口供判定四种结局之一。参数 { accusedSuspectId, interceptWardId, preserveLongyouLedger?: boolean }。',
    code: CLOSE_CASE_CODE,
  },
};
