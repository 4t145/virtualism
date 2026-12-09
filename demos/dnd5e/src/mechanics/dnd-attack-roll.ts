import type { JsonObject } from '@virtualism/shared';
import {
  createSeededDiceRoller,
  type MechanicExecutionContext,
  type MechanicHandlerResult,
  readOptionalFiniteNumberPath,
  rollSeededD20,
  sumNumbers,
} from '@virtualism/state-mechanics';
import { z } from 'zod';
import { computeDndAbilityModifier } from './abilities.ts';
import { DEFAULT_DND_ABILITY_SCORE, DEFAULT_DND_PROFICIENCY_BONUS } from './dnd-ability-check.ts';

export const DND_ATTACK_ROLL_MECHANIC_ID = 'dnd_attack_roll' as const;
export const DEFAULT_DND_ATTACK_BONUS = 5;
export const MIN_DAMAGE_DICE_COUNT = 1;
export const MAX_DAMAGE_DICE_COUNT = 20;
export const MIN_DAMAGE_DICE_SIDES = 2;
export const MAX_DAMAGE_DICE_SIDES = 100;

export const DND_ATTACK_ABILITIES = ['str', 'dex', 'int', 'wis', 'cha'] as const;

export type DndAttackAbility = (typeof DND_ATTACK_ABILITIES)[number];

export type DndAttackHitOutcome = 'critical_hit' | 'hit' | 'miss' | 'critical_miss';

const DAMAGE_DICE_PATTERN = /^(\d+)d(\d+)(?:\s*([+-])\s*(\d+))?$/i;

interface ParsedDamageDice {
  readonly count: number;
  readonly sides: number;
  readonly modifier: number;
}

type ParseDamageDiceResult =
  | { readonly ok: true; readonly value: ParsedDamageDice }
  | { readonly ok: false; readonly error: string };

function parseDamageDiceFormula(raw: string): ParseDamageDiceResult {
  const match = DAMAGE_DICE_PATTERN.exec(raw.trim());
  if (match === null) {
    return {
      ok: false,
      error: `Invalid damageDice "${raw}": expected "<count>d<sides>[+/-<mod>]" (e.g. "1d8+3", "2d6")`,
    };
  }
  const count = Number.parseInt(match[1] ?? '', 10);
  const sides = Number.parseInt(match[2] ?? '', 10);
  const sign = match[3];
  const rawMod = match[4];

  if (
    !Number.isSafeInteger(count) ||
    count < MIN_DAMAGE_DICE_COUNT ||
    count > MAX_DAMAGE_DICE_COUNT
  ) {
    return {
      ok: false,
      error: `Damage dice count ${count} must be between ${MIN_DAMAGE_DICE_COUNT} and ${MAX_DAMAGE_DICE_COUNT}`,
    };
  }
  if (
    !Number.isSafeInteger(sides) ||
    sides < MIN_DAMAGE_DICE_SIDES ||
    sides > MAX_DAMAGE_DICE_SIDES
  ) {
    return {
      ok: false,
      error: `Damage dice sides ${sides} must be between ${MIN_DAMAGE_DICE_SIDES} and ${MAX_DAMAGE_DICE_SIDES}`,
    };
  }

  let modifier = 0;
  if (sign !== undefined && rawMod !== undefined) {
    const absMod = Number.parseInt(rawMod, 10);
    if (!Number.isSafeInteger(absMod)) {
      return { ok: false, error: `Invalid damage modifier in "${raw}"` };
    }
    modifier = sign === '-' ? -absMod : absMod;
  }

  return {
    ok: true,
    value: {
      count,
      sides,
      modifier: modifier === 0 ? 0 : modifier,
    },
  };
}

function formatDamageFormula(count: number, sides: number, modifier: number): string {
  if (modifier > 0) {
    return `${count}d${sides}+${modifier}`;
  }
  if (modifier < 0) {
    return `${count}d${sides}${modifier}`;
  }
  return `${count}d${sides}`;
}

const dndAttackRollParamsSchema = z.object({
  attacker: z.string().trim().min(1),
  target: z.string().trim().min(1).optional(),
  weaponOrSpell: z.string().trim().min(1),
  attackBonus: z
    .number()
    .refine((n) => Number.isFinite(n), 'attackBonus must be finite')
    .optional(),
  ability: z.enum(DND_ATTACK_ABILITIES).optional(),
  proficient: z.boolean().default(true),
  targetAc: z.number().int().min(1),
  damageDice: z.string().trim().min(1),
  damageType: z.string().trim().min(1).optional(),
  mode: z.enum(['normal', 'advantage', 'disadvantage']).default('normal'),
});

function resolveAttackBonus(
  attackBonus: number | undefined,
  ability: DndAttackAbility | undefined,
  proficient: boolean,
  worldState: Readonly<JsonObject>,
): number {
  if (attackBonus !== undefined) {
    return attackBonus === 0 ? 0 : attackBonus;
  }
  if (ability !== undefined) {
    const abilityScore =
      readOptionalFiniteNumberPath(worldState, `pc.abilities.${ability}`) ??
      DEFAULT_DND_ABILITY_SCORE;
    const abilityMod = computeDndAbilityModifier(abilityScore);
    const profBonus = proficient
      ? (readOptionalFiniteNumberPath(worldState, 'pc.proficiencyBonus') ??
        DEFAULT_DND_PROFICIENCY_BONUS)
      : 0;
    const sum = abilityMod + profBonus;
    return sum === 0 ? 0 : sum;
  }
  return DEFAULT_DND_ATTACK_BONUS;
}

function classifyAttackHitOutcome(
  keptD20: number,
  toHitTotal: number,
  targetAc: number,
): DndAttackHitOutcome {
  if (keptD20 === 1) {
    return 'critical_miss';
  }
  if (keptD20 === 20) {
    return 'critical_hit';
  }
  return toHitTotal >= targetAc ? 'hit' : 'miss';
}

/**
 * D&D 5e SRD 5.1 `dnd_attack_roll` mechanic: resolves weapon & spell attack rolls
 * against `targetAc` using deterministic session-seeded rolls. Nat 1 always misses, Nat 20
 * always hits and doubles the number of damage dice rolled while keeping flat modifiers once.
 */
export function runDndAttackRollMechanic(
  rawParams: Readonly<JsonObject>,
  context: Readonly<MechanicExecutionContext>,
): MechanicHandlerResult {
  const parsed = dndAttackRollParamsSchema.safeParse(rawParams);
  if (!parsed.success) {
    return {
      valid: false,
      error: parsed.error.issues.map((issue) => issue.message).join('; '),
    };
  }

  const {
    attacker,
    target,
    weaponOrSpell,
    attackBonus,
    ability,
    proficient,
    targetAc,
    damageDice,
    damageType,
    mode,
  } = parsed.data;

  const parsedDamage = parseDamageDiceFormula(damageDice);
  if (!parsedDamage.ok) {
    return {
      valid: false,
      error: parsedDamage.error,
    };
  }

  const resolvedAttackBonus = resolveAttackBonus(
    attackBonus,
    ability,
    proficient,
    context.worldState,
  );
  const rollOne = createSeededDiceRoller(
    context.session.id,
    context.turn,
    context.step,
    context.callIndex,
  );

  const { d20Rolls, keptD20 } = rollSeededD20(rollOne, mode);
  const toHitTotal = keptD20 + resolvedAttackBonus;
  const hitOutcome = classifyAttackHitOutcome(keptD20, toHitTotal, targetAc);

  const { count, sides, modifier: damageModifier } = parsedDamage.value;
  const rolledDiceCount =
    hitOutcome === 'critical_hit' ? count * 2 : hitOutcome === 'hit' ? count : 0;

  const damageRolls: number[] = [];
  for (let i = 0; i < rolledDiceCount; i += 1) {
    damageRolls.push(rollOne(sides));
  }

  const damageTotal =
    rolledDiceCount > 0 ? Math.max(0, sumNumbers(damageRolls) + damageModifier) : 0;
  const effectiveFormulaCount = hitOutcome === 'critical_hit' ? count * 2 : count;
  const damageFormula = formatDamageFormula(effectiveFormulaCount, sides, damageModifier);

  return {
    valid: true,
    attacker,
    ...(target !== undefined ? { target } : {}),
    weaponOrSpell,
    mode,
    d20Rolls: [...d20Rolls],
    keptD20,
    attackBonus: resolvedAttackBonus,
    toHitTotal: toHitTotal === 0 ? 0 : toHitTotal,
    targetAc,
    hitOutcome,
    damageFormula,
    damageRolls,
    damageModifier,
    damageTotal: damageTotal === 0 ? 0 : damageTotal,
    ...(damageType !== undefined ? { damageType } : {}),
  };
}
