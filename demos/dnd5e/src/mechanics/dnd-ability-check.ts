import type { JsonObject } from '@virtualism/shared';
import {
  createSeededDiceRoller,
  type DiceCheckOutcome,
  type MechanicExecutionContext,
  type MechanicHandlerResult,
  readOptionalFiniteNumberPath,
  rollSeededD20,
} from '@virtualism/state-mechanics';
import { z } from 'zod';
import { computeDndAbilityModifier, DND_ABILITIES } from './abilities.ts';

export const DND_ABILITY_CHECK_MECHANIC_ID = 'dnd_ability_check' as const;
export const DEFAULT_DND_ABILITY_SCORE = 10;
export const DEFAULT_DND_PROFICIENCY_BONUS = 2;

export type DndProficiencyLevel = 'none' | 'proficient' | 'expertise';

const dndAbilityCheckParamsSchema = z.object({
  ability: z.enum(DND_ABILITIES),
  skill: z.string().trim().min(1).optional(),
  proficient: z.enum(['none', 'proficient', 'expertise']).default('none'),
  abilityScore: z.number().int().min(1).max(30).optional(),
  proficiencyBonus: z.number().int().min(0).max(12).optional(),
  bonus: z
    .number()
    .refine((n) => Number.isFinite(n), 'bonus must be finite')
    .default(0),
  dc: z
    .number()
    .refine((n) => Number.isFinite(n), 'dc must be finite')
    .optional(),
  mode: z.enum(['normal', 'advantage', 'disadvantage']).default('normal'),
});

function classifyAbilityCheckOutcome(
  keptD20: number,
  total: number,
  dc: number | undefined,
): DiceCheckOutcome {
  if (keptD20 === 20) {
    return 'critical_success';
  }
  if (keptD20 === 1) {
    return 'critical_failure';
  }
  if (dc !== undefined) {
    return total >= dc ? 'success' : 'failure';
  }
  return 'success';
}

function resolveProficiencyApplied(level: DndProficiencyLevel, proficiencyBonus: number): number {
  switch (level) {
    case 'expertise':
      return proficiencyBonus * 2;
    case 'proficient':
      return proficiencyBonus;
    case 'none':
      return 0;
  }
}

/**
 * D&D 5e SRD 5.1 `dnd_ability_check` mechanic: resolves ability checks, skill checks,
 * and saving throws with deterministic session-seeded d20 rolls, automatic `pc.abilities.<ability>`
 * and `pc.proficiencyBonus` lookup from `worldState`, advantage/disadvantage, and Nat 20 / Nat 1
 * classification.
 */
export function runDndAbilityCheckMechanic(
  rawParams: Readonly<JsonObject>,
  context: Readonly<MechanicExecutionContext>,
): MechanicHandlerResult {
  const parsed = dndAbilityCheckParamsSchema.safeParse(rawParams);
  if (!parsed.success) {
    return {
      valid: false,
      error: parsed.error.issues.map((issue) => issue.message).join('; '),
    };
  }

  const { ability, skill, proficient, abilityScore, proficiencyBonus, bonus, dc, mode } =
    parsed.data;

  const resolvedAbilityScore =
    abilityScore ??
    readOptionalFiniteNumberPath(context.worldState, `pc.abilities.${ability}`) ??
    DEFAULT_DND_ABILITY_SCORE;
  const resolvedProf =
    proficiencyBonus ??
    readOptionalFiniteNumberPath(context.worldState, 'pc.proficiencyBonus') ??
    DEFAULT_DND_PROFICIENCY_BONUS;

  const abilityMod = computeDndAbilityModifier(resolvedAbilityScore);
  const appliedProfBonus = resolveProficiencyApplied(proficient, resolvedProf);

  const rollOne = createSeededDiceRoller(
    context.session.id,
    context.turn,
    context.step,
    context.callIndex,
  );
  const { d20Rolls, keptD20 } = rollSeededD20(rollOne, mode);
  const normalizedBonus = bonus === 0 ? 0 : bonus;
  const total = keptD20 + abilityMod + appliedProfBonus + normalizedBonus;
  const outcome = classifyAbilityCheckOutcome(keptD20, total, dc);

  return {
    valid: true,
    ability,
    ...(skill !== undefined ? { skill } : {}),
    mode,
    d20Rolls: [...d20Rolls],
    keptD20,
    abilityScore: resolvedAbilityScore,
    abilityMod,
    proficiency: proficient,
    appliedProfBonus,
    bonus: normalizedBonus,
    total: total === 0 ? 0 : total,
    ...(dc !== undefined ? { dc } : {}),
    outcome,
  };
}
