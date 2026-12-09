import { type CharacterDef, isPlainObject, type JsonObject } from '@virtualism/shared';
import type { NarrativeTurn, StoryRenderData } from '@virtualism/web/client';

export const DND5E_CRPG_RENDERER_ID = 'plugin:dnd5e-crpg';

export const DND_ABILITY_KEYS = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;
export type DndAbilityKey = (typeof DND_ABILITY_KEYS)[number];

export type DndVitalState = 'healthy' | 'bloodied' | 'downed';
export type DndClassArchetype = 'paladin' | 'wizard' | 'adventurer';

export interface DndAbilityStat {
  readonly key: DndAbilityKey;
  readonly score: number;
  readonly modifier: number;
}

export interface DndHeroSheetView {
  readonly name: string;
  readonly classTitle: string;
  readonly level: number;
  readonly archetype: DndClassArchetype;
  readonly hp: number;
  readonly maxHp: number;
  readonly vitalState: DndVitalState;
  readonly hpDelta?: number;
  readonly ac: number;
  readonly gold: number;
  readonly goldDelta?: number;
  readonly proficiencyBonus: number;
  readonly spellSlots1: number;
  readonly maxSpellSlots1: number;
  readonly spellSlotsDelta?: number;
  readonly potions: number;
  readonly potionsDelta?: number;
  readonly abilities: Readonly<Record<DndAbilityKey, DndAbilityStat>>;
  readonly conditions: readonly string[];
  readonly inventory: readonly string[];
  readonly primaryWeapon: string | undefined;
}

export interface DndEnemyView {
  readonly id: string;
  readonly name: string;
  readonly hp: number;
  readonly maxHp: number;
  readonly ac: number;
  readonly note?: string;
  readonly hpDelta?: number;
}

export interface DndCombatView {
  readonly active: boolean;
  readonly round: number;
  readonly zone: string;
  readonly enemies: readonly DndEnemyView[];
}

export interface DndCompanionView {
  readonly character: CharacterDef;
  readonly latestEmotion?: string;
}

export interface DndQuestView {
  readonly stage: string;
  readonly companionTrust: number;
  readonly elvenOathUnlocked: boolean;
  readonly clues: readonly string[];
  readonly unlockedSecrets: readonly string[];
}

export type DndLatestRollView =
  | {
      readonly kind: 'ability';
      readonly turn: number;
      readonly ability?: DndAbilityKey;
      readonly skill?: string;
      readonly keptD20: number;
      readonly total: number;
      readonly dc?: number;
      readonly outcome?: string;
      readonly mode: string;
    }
  | {
      readonly kind: 'attack';
      readonly turn: number;
      readonly attacker?: string;
      readonly target?: string;
      readonly weaponOrSpell?: string;
      readonly keptD20: number;
      readonly toHitTotal: number;
      readonly targetAc: number;
      readonly hitOutcome: string;
      readonly damageTotal: number;
      readonly damageType?: string;
      readonly mode: string;
    };

export interface DndCrpgViewModel {
  readonly pc: DndHeroSheetView;
  readonly combat: DndCombatView;
  readonly quest: DndQuestView;
  readonly companions: readonly DndCompanionView[];
  readonly latestRoll?: DndLatestRollView;
}

export function computeDndAbilityModifier(score: number): number {
  const mod = Math.floor((score - 10) / 2);
  return mod === 0 ? 0 : mod;
}

export function formatSignedModifier(mod: number): string {
  return mod >= 0 ? `+${mod}` : String(mod);
}

/**
 * Pure matcher identifying D&D 5e sessions either by active layer/scenario lineage
 * (`dnd-*`) or by the presence of the D&D 5e `pc.abilities` state contract structure.
 */
export function isDnd5eStorySession(data: Readonly<StoryRenderData>): boolean {
  if (data.layerOrder?.some((layerId) => layerId.startsWith('dnd-')) === true) {
    return true;
  }
  if (data.scenarioId?.startsWith('dnd-') === true) {
    return true;
  }
  const pcRaw = data.worldState.publicState['pc'];
  return isPlainObject(pcRaw) && isPlainObject(pcRaw['abilities']);
}

function readInt(source: Readonly<JsonObject> | undefined, key: string, fallback: number): number {
  const val = source?.[key];
  return typeof val === 'number' && Number.isFinite(val) ? Math.trunc(val) : fallback;
}

function readString(
  source: Readonly<JsonObject> | undefined,
  key: string,
  fallback: string,
): string {
  const val = source?.[key];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : fallback;
}

function readStringArray(source: Readonly<JsonObject> | undefined, key: string): readonly string[] {
  const raw = source?.[key];
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());
}

function detectClassArchetype(
  classTitle: string,
  inventory: readonly string[],
  maxSpellSlots1: number,
): DndClassArchetype {
  const lower = classTitle.toLowerCase();
  if (
    classTitle.includes('圣武士') ||
    classTitle.includes('骑士') ||
    lower.includes('paladin') ||
    inventory.some((item) => item.includes('圣徽') || item.toLowerCase().includes('holy symbol'))
  ) {
    return 'paladin';
  }
  if (
    classTitle.includes('法师') ||
    classTitle.includes('术士') ||
    classTitle.includes('巫师') ||
    lower.includes('wizard') ||
    lower.includes('sorcerer') ||
    lower.includes('mage') ||
    (maxSpellSlots1 >= 4 &&
      inventory.some((item) => item.includes('法书') || item.includes('法器')))
  ) {
    return 'wizard';
  }
  return 'adventurer';
}

function detectPrimaryWeapon(
  inventory: readonly string[],
  archetype: DndClassArchetype,
): string | undefined {
  for (const item of inventory) {
    if (
      item.includes('剑') ||
      item.includes('斧') ||
      item.includes('锤') ||
      item.includes('弓') ||
      item.includes('匕首') ||
      item.includes('法杖') ||
      item.includes('法器') ||
      /sword|axe|mace|bow|dagger|staff|focus/i.test(item)
    ) {
      const cleanName = item.split(/[（(]/)[0]?.trim();
      if (cleanName !== undefined && cleanName.length > 0) {
        return cleanName;
      }
    }
  }
  if (archetype === 'paladin') {
    return undefined;
  }
  return undefined;
}

function isDndAbilityKey(raw: unknown): raw is DndAbilityKey {
  return (
    raw === 'str' ||
    raw === 'dex' ||
    raw === 'con' ||
    raw === 'int' ||
    raw === 'wis' ||
    raw === 'cha'
  );
}

function extractLatestDndRollAndSecrets(turns: readonly NarrativeTurn[]): {
  readonly latestRoll?: DndLatestRollView;
  readonly unlockedSecrets: readonly string[];
} {
  let latestRoll: DndLatestRollView | undefined;
  const secretsSet = new Set<string>();

  for (const turn of turns) {
    for (const call of turn.toolCalls) {
      if (!isPlainObject(call.resultJson)) {
        continue;
      }
      const res = call.resultJson;
      const mechanicId = res['mechanicId'];

      if (mechanicId === 'reveal_secret' && res['unlocked'] === true) {
        const secretVal = res['value'];
        const secretPath = typeof res['secretPath'] === 'string' ? res['secretPath'] : '';
        if (typeof secretVal === 'string' && secretVal.trim().length > 0) {
          secretsSet.add(secretVal.trim());
        } else if (secretPath.length > 0) {
          secretsSet.add(secretPath);
        }
        continue;
      }

      if (mechanicId === 'dnd_ability_check') {
        const keptD20 = res['keptD20'];
        const total = res['total'];
        if (typeof keptD20 === 'number' && typeof total === 'number') {
          const ability = isDndAbilityKey(res['ability']) ? res['ability'] : undefined;
          const skill = typeof res['skill'] === 'string' ? res['skill'] : undefined;
          const dc = typeof res['dc'] === 'number' ? res['dc'] : undefined;
          const outcome = typeof res['outcome'] === 'string' ? res['outcome'] : undefined;
          const mode = typeof res['mode'] === 'string' ? res['mode'] : 'normal';
          latestRoll = {
            kind: 'ability',
            turn: turn.turn,
            ...(ability !== undefined ? { ability } : {}),
            ...(skill !== undefined ? { skill } : {}),
            keptD20,
            total,
            ...(dc !== undefined ? { dc } : {}),
            ...(outcome !== undefined ? { outcome } : {}),
            mode,
          };
        }
        continue;
      }

      if (mechanicId === 'dnd_attack_roll') {
        const keptD20 = res['keptD20'];
        const toHitTotal = res['toHitTotal'];
        const targetAc = res['targetAc'];
        const hitOutcome = res['hitOutcome'];
        if (
          typeof keptD20 === 'number' &&
          typeof toHitTotal === 'number' &&
          typeof targetAc === 'number' &&
          typeof hitOutcome === 'string'
        ) {
          const attacker = typeof res['attacker'] === 'string' ? res['attacker'] : undefined;
          const target = typeof res['target'] === 'string' ? res['target'] : undefined;
          const weaponOrSpell =
            typeof res['weaponOrSpell'] === 'string' ? res['weaponOrSpell'] : undefined;
          const damageTotal = typeof res['damageTotal'] === 'number' ? res['damageTotal'] : 0;
          const damageType = typeof res['damageType'] === 'string' ? res['damageType'] : undefined;
          const mode = typeof res['mode'] === 'string' ? res['mode'] : 'normal';
          latestRoll = {
            kind: 'attack',
            turn: turn.turn,
            ...(attacker !== undefined ? { attacker } : {}),
            ...(target !== undefined ? { target } : {}),
            ...(weaponOrSpell !== undefined ? { weaponOrSpell } : {}),
            keptD20,
            toHitTotal,
            targetAc,
            hitOutcome,
            damageTotal,
            ...(damageType !== undefined ? { damageType } : {}),
            mode,
          };
        }
      }
    }
  }

  return {
    ...(latestRoll !== undefined ? { latestRoll } : {}),
    unlockedSecrets: [...secretsSet],
  };
}

function extractLatestEmotionsByCharacter(
  turns: readonly NarrativeTurn[],
): Readonly<Record<string, string>> {
  const latest: Record<string, string> = {};
  for (const turn of turns) {
    for (const seg of turn.segments) {
      if (seg.kind === 'speech') {
        const emotion = seg.attributes['emotion'];
        if (typeof emotion === 'string' && emotion.trim().length > 0) {
          latest[seg.characterId] = emotion.trim();
        }
      }
    }
  }
  return latest;
}

/**
 * Pure projection transforming diegetic `StoryRenderData` into a normalized
 * `DndCrpgViewModel` ready for declarative CRPG rendering.
 */
export function projectDndCrpgViewModel(data: Readonly<StoryRenderData>): DndCrpgViewModel {
  const state = data.worldState.publicState;
  const changes = data.worldState.recentChanges;

  const pcObj = isPlainObject(state['pc']) ? state['pc'] : undefined;
  const abilitiesObj =
    pcObj !== undefined && isPlainObject(pcObj['abilities']) ? pcObj['abilities'] : undefined;
  const combatObj = isPlainObject(state['combat']) ? state['combat'] : undefined;
  const enemiesObj =
    combatObj !== undefined && isPlainObject(combatObj['enemies'])
      ? combatObj['enemies']
      : undefined;
  const questObj = isPlainObject(state['quest']) ? state['quest'] : undefined;

  const name = readString(pcObj, 'name', 'Adventurer');
  const classTitle = readString(pcObj, 'classTitle', 'Lv.1');
  const level = Math.max(1, readInt(pcObj, 'level', 1));
  const maxHp = Math.max(1, readInt(pcObj, 'maxHp', 12));
  const hp = Math.max(0, Math.min(maxHp, readInt(pcObj, 'hp', maxHp)));
  const vitalState: DndVitalState = hp <= 0 ? 'downed' : hp <= 10 ? 'bloodied' : 'healthy';

  const ac = Math.max(1, readInt(pcObj, 'ac', 12));
  const gold = Math.max(0, readInt(pcObj, 'gold', 0));
  const proficiencyBonus = Math.max(2, readInt(pcObj, 'proficiencyBonus', 2));
  const maxSpellSlots1 = Math.max(0, readInt(pcObj, 'maxSpellSlots1', 0));
  const spellSlots1 = Math.max(0, Math.min(maxSpellSlots1, readInt(pcObj, 'spellSlots1', 0)));
  const potions = Math.max(0, readInt(pcObj, 'potions', 0));
  const conditions = readStringArray(pcObj, 'conditions');
  const inventory = readStringArray(pcObj, 'inventory');

  const abilities = {
    str: {
      key: 'str' as const,
      score: readInt(abilitiesObj, 'str', 10),
      modifier: computeDndAbilityModifier(readInt(abilitiesObj, 'str', 10)),
    },
    dex: {
      key: 'dex' as const,
      score: readInt(abilitiesObj, 'dex', 10),
      modifier: computeDndAbilityModifier(readInt(abilitiesObj, 'dex', 10)),
    },
    con: {
      key: 'con' as const,
      score: readInt(abilitiesObj, 'con', 10),
      modifier: computeDndAbilityModifier(readInt(abilitiesObj, 'con', 10)),
    },
    int: {
      key: 'int' as const,
      score: readInt(abilitiesObj, 'int', 10),
      modifier: computeDndAbilityModifier(readInt(abilitiesObj, 'int', 10)),
    },
    wis: {
      key: 'wis' as const,
      score: readInt(abilitiesObj, 'wis', 10),
      modifier: computeDndAbilityModifier(readInt(abilitiesObj, 'wis', 10)),
    },
    cha: {
      key: 'cha' as const,
      score: readInt(abilitiesObj, 'cha', 10),
      modifier: computeDndAbilityModifier(readInt(abilitiesObj, 'cha', 10)),
    },
  };

  const archetype = detectClassArchetype(classTitle, inventory, maxSpellSlots1);
  const primaryWeapon = detectPrimaryWeapon(inventory, archetype);

  const hpDelta = changes['pc.hp']?.numericDelta;
  const goldDelta = changes['pc.gold']?.numericDelta;
  const spellSlotsDelta = changes['pc.spellSlots1']?.numericDelta;
  const potionsDelta = changes['pc.potions']?.numericDelta;

  const enemies: DndEnemyView[] = [];
  if (enemiesObj !== undefined) {
    for (const [enemyId, rawEnemy] of Object.entries(enemiesObj)) {
      if (!isPlainObject(rawEnemy)) {
        continue;
      }
      const enemyMaxHp = Math.max(1, readInt(rawEnemy, 'maxHp', 10));
      const enemyHp = Math.max(0, readInt(rawEnemy, 'hp', enemyMaxHp));
      const enemyAc = Math.max(1, readInt(rawEnemy, 'ac', 10));
      const enemyName = readString(rawEnemy, 'name', enemyId);
      const note =
        typeof rawEnemy['note'] === 'string' && rawEnemy['note'].trim().length > 0
          ? rawEnemy['note'].trim()
          : undefined;
      const enemyHpDelta = changes[`combat.enemies.${enemyId}.hp`]?.numericDelta;
      enemies.push({
        id: enemyId,
        name: enemyName,
        hp: enemyHp,
        maxHp: enemyMaxHp,
        ac: enemyAc,
        ...(note !== undefined ? { note } : {}),
        ...(enemyHpDelta !== undefined ? { hpDelta: enemyHpDelta } : {}),
      });
    }
  }

  const combatActive = combatObj?.['active'] === true || enemies.length > 0;
  const round = Math.max(combatActive ? 1 : 0, readInt(combatObj, 'round', 0));
  const zone = readString(combatObj, 'zone', '—');

  const questStage = readString(questObj, 'stage', zone);
  const companionTrust = Math.max(0, Math.min(100, readInt(questObj, 'companionTrust', 0)));
  const clues = readStringArray(questObj, 'clues');

  const { latestRoll, unlockedSecrets } = extractLatestDndRollAndSecrets(data.conversation.turns);
  const latestEmotions = extractLatestEmotionsByCharacter(data.conversation.turns);

  const companions: DndCompanionView[] = Object.values(data.characters).map((character) => {
    const latestEmotion = latestEmotions[character.id];
    return {
      character,
      ...(latestEmotion !== undefined ? { latestEmotion } : {}),
    };
  });

  return {
    pc: {
      name,
      classTitle,
      level,
      archetype,
      hp,
      maxHp,
      vitalState,
      ...(hpDelta !== undefined ? { hpDelta } : {}),
      ac,
      gold,
      ...(goldDelta !== undefined ? { goldDelta } : {}),
      proficiencyBonus,
      spellSlots1,
      maxSpellSlots1,
      ...(spellSlotsDelta !== undefined ? { spellSlotsDelta } : {}),
      potions,
      ...(potionsDelta !== undefined ? { potionsDelta } : {}),
      abilities,
      conditions,
      inventory,
      primaryWeapon,
    },
    combat: {
      active: combatActive,
      round,
      zone,
      enemies,
    },
    quest: {
      stage: questStage,
      companionTrust,
      elvenOathUnlocked: companionTrust >= 25,
      clues,
      unlockedSecrets,
    },
    companions,
    ...(latestRoll !== undefined ? { latestRoll } : {}),
  };
}
