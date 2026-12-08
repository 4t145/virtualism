import { createHmac } from 'node:crypto';
import { isPlainObject, type JsonObject, type JsonValue } from '@virtualism/shared';
import { z } from 'zod';
import type { MechanicExecutionContext, MechanicHandlerResult } from '../mechanics.ts';

export const DICE_CHECK_MECHANIC_ID = 'dice_check' as const;
export const MIN_DICE_SIDES = 2;
export const MAX_DICE_SIDES = 1000;
export const MIN_DICE_COUNT = 1;
export const MAX_DICE_COUNT = 20;

const FORBIDDEN_PATH_SEGMENTS: ReadonlySet<string> = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);

const UINT32_RANGE = 0x1_0000_0000;

export type DiceRollMode = 'normal' | 'advantage' | 'disadvantage';

export type DiceCheckOutcome = 'critical_success' | 'success' | 'failure' | 'critical_failure';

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

/**
 * Unbiased deterministic integer draw in `[1, sides]` using HMAC-SHA256 seeded with
 * `(key = sessionId, data = "${turn}:${step}:${callIndex}:${drawCounter}")`.
 */
function createSeededDiceRoller(
  sessionId: string,
  turn: number,
  step: number,
  callIndex: number,
): (sides: number) => number {
  let drawCounter = 0;

  return (sides: number): number => {
    const limit = Math.floor(UINT32_RANGE / sides) * sides;
    while (true) {
      const digest = createHmac('sha256', sessionId)
        .update(`${turn}:${step}:${callIndex}:${drawCounter}`)
        .digest();
      drawCounter += 1;
      const value = digest.readUInt32BE(0);
      if (value < limit) {
        return (value % sides) + 1;
      }
    }
  };
}

function readNumericPath(state: Readonly<JsonObject>, pathExpr: string): number {
  const segments = pathExpr.split('.');
  let current: JsonValue | undefined = state;

  for (const segment of segments) {
    if (segment.length === 0 || FORBIDDEN_PATH_SEGMENTS.has(segment)) {
      return 0;
    }
    if (
      current === undefined ||
      current === null ||
      typeof current !== 'object' ||
      Array.isArray(current) ||
      !isPlainObject(current) ||
      !Object.hasOwn(current, segment)
    ) {
      return 0;
    }
    current = current[segment];
  }

  return typeof current === 'number' && Number.isFinite(current) ? current : 0;
}

function sumNumbers(values: readonly number[]): number {
  let total = 0;
  for (const v of values) {
    total += v;
  }
  return total;
}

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
