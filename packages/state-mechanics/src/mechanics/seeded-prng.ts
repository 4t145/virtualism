import { createHmac } from 'node:crypto';
import { isPlainObject, type JsonObject, type JsonValue } from '@virtualism/shared';

const FORBIDDEN_PATH_SEGMENTS: ReadonlySet<string> = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);

const UINT32_RANGE = 0x1_0000_0000;

export type DiceRollMode = 'normal' | 'advantage' | 'disadvantage';

export type DiceCheckOutcome = 'critical_success' | 'success' | 'failure' | 'critical_failure';

export const DND_ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;

export type DndAbility = (typeof DND_ABILITIES)[number];

/**
 * Unbiased deterministic integer draw in `[1, sides]` using HMAC-SHA256 seeded with
 * `(key = sessionId, data = "${turn}:${step}:${callIndex}:${drawCounter}")`.
 * Replays identically within a session and diverges automatically across forked child sessions.
 */
export function createSeededDiceRoller(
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

/**
 * Rolls 1d20 (`normal`) or 2d20 (`advantage` keeps max, `disadvantage` keeps min)
 * using the supplied deterministic roller.
 */
export function rollSeededD20(
  rollOne: (sides: number) => number,
  mode: DiceRollMode,
): {
  readonly d20Rolls: readonly number[];
  readonly keptD20: number;
} {
  if (mode === 'normal') {
    const first = rollOne(20);
    return {
      d20Rolls: [first],
      keptD20: first,
    };
  }
  const first = rollOne(20);
  const second = rollOne(20);
  return {
    d20Rolls: [first, second],
    keptD20: mode === 'advantage' ? Math.max(first, second) : Math.min(first, second),
  };
}

/**
 * Safely traverses a dotted path inside `state`, returning the finite numeric value
 * or `undefined` if any segment is missing, non-numeric, or prototype-forbidden.
 */
export function readOptionalFiniteNumberPath(
  state: Readonly<JsonObject>,
  pathExpr: string,
): number | undefined {
  const segments = pathExpr.split('.');
  let current: JsonValue | undefined = state;

  for (const segment of segments) {
    if (segment.length === 0 || FORBIDDEN_PATH_SEGMENTS.has(segment)) {
      return undefined;
    }
    if (
      current === undefined ||
      current === null ||
      typeof current !== 'object' ||
      Array.isArray(current) ||
      !isPlainObject(current) ||
      !Object.hasOwn(current, segment)
    ) {
      return undefined;
    }
    current = current[segment];
  }

  return typeof current === 'number' && Number.isFinite(current) ? current : undefined;
}

export function readNumericPath(state: Readonly<JsonObject>, pathExpr: string): number {
  return readOptionalFiniteNumberPath(state, pathExpr) ?? 0;
}

export function sumNumbers(values: readonly number[]): number {
  let total = 0;
  for (const v of values) {
    total += v;
  }
  return total;
}

/** Standard D&D 5e SRD 5.1 ability score modifier: `floor((score - 10) / 2)`. */
export function computeDndAbilityModifier(abilityScore: number): number {
  const mod = Math.floor((abilityScore - 10) / 2);
  return mod === 0 ? 0 : mod;
}
