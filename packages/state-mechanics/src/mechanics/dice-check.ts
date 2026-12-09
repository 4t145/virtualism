import type { JsonObject } from '@virtualism/shared';
import { z } from 'zod';
import type { MechanicExecutionContext, MechanicHandlerResult } from '../mechanics.ts';
import {
  createSeededDiceRoller,
  type DiceCheckOutcome,
  type DiceRollMode,
  readNumericPath,
  sumNumbers,
} from './seeded-prng.ts';

export type { DiceCheckOutcome, DiceRollMode };

export const DICE_CHECK_MECHANIC_ID = 'dice_check' as const;
export const MIN_DICE_SIDES = 2;
export const MAX_DICE_SIDES = 1000;
export const MIN_DICE_COUNT = 1;
export const MAX_DICE_COUNT = 20;

const diceCheckParamsSchema = z.object({
  sides: z.number().int().min(MIN_DICE_SIDES).max(MAX_DICE_SIDES).default(20),
  count: z.number().int().min(MIN_DICE_COUNT).max(MAX_DICE_COUNT).default(1),
  modifier: z
    .number()
    .refine((n) => Number.isFinite(n), 'modifier must be finite')
    .default(0),
  statPath: z.string().min(1).optional(),
  dc: z
    .number()
    .refine((n) => Number.isFinite(n), 'dc must be finite')
    .optional(),
  mode: z.enum(['normal', 'advantage', 'disadvantage']).default('normal'),
});

function classifyOutcome(
  sides: number,
  count: number,
  keptRolls: readonly number[],
  total: number,
  dc: number | undefined,
): DiceCheckOutcome {
  if (count === 1 && sides === 20) {
    const die = keptRolls[0];
    if (die === 20) {
      return 'critical_success';
    }
    if (die === 1) {
      return 'critical_failure';
    }
  }
  if (dc !== undefined) {
    return total >= dc ? 'success' : 'failure';
  }
  return 'success';
}

/**
 * Built-in `dice_check` mechanic: deterministic per-session HMAC-SHA256 seeded rolls
 * that replay identically within a session and diverge automatically across forked
 * child sessions.
 */
export function runDiceCheckMechanic(
  rawParams: Readonly<JsonObject>,
  context: Readonly<MechanicExecutionContext>,
): MechanicHandlerResult {
  const parsed = diceCheckParamsSchema.safeParse(rawParams);
  if (!parsed.success) {
    return {
      valid: false,
      error: parsed.error.issues.map((issue) => issue.message).join('; '),
    };
  }

  const { sides, count, modifier, statPath, dc, mode } = parsed.data;
  const rollOne = createSeededDiceRoller(
    context.session.id,
    context.turn,
    context.step,
    context.callIndex,
  );

  let rolls: number[];
  let keptRolls: number[];

  if (mode === 'normal') {
    rolls = [];
    for (let i = 0; i < count; i += 1) {
      rolls.push(rollOne(sides));
    }
    keptRolls = [...rolls];
  } else {
    const poolA: number[] = [];
    const poolB: number[] = [];
    for (let i = 0; i < count; i += 1) {
      poolA.push(rollOne(sides));
    }
    for (let i = 0; i < count; i += 1) {
      poolB.push(rollOne(sides));
    }
    rolls = [...poolA, ...poolB];
    const sumA = sumNumbers(poolA);
    const sumB = sumNumbers(poolB);
    if (mode === 'advantage') {
      keptRolls = sumA >= sumB ? poolA : poolB;
    } else {
      keptRolls = sumA <= sumB ? poolA : poolB;
    }
  }

  const statBonus = statPath !== undefined ? readNumericPath(context.worldState, statPath) : 0;
  const total = sumNumbers(keptRolls) + statBonus + modifier;
  const outcome = classifyOutcome(sides, count, keptRolls, total, dc);

  return {
    sides,
    count,
    mode,
    rolls,
    keptRolls,
    statBonus,
    modifier,
    total,
    dc: dc ?? null,
    outcome,
  };
}
