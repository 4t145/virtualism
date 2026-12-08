import { evaluateWhen, isPlainObject, type JsonObject, type JsonValue } from '@virtualism/shared';
import { z } from 'zod';
import type { MechanicExecutionContext, MechanicHandlerResult } from '../mechanics.ts';

export const REVEAL_SECRET_MECHANIC_ID = 'reveal_secret' as const;

const FORBIDDEN_PATH_SEGMENTS: ReadonlySet<string> = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);

const revealSecretParamsSchema = z.object({
  secretPath: z.string().min(1),
  conditionExpr: z.string().optional(),
});

function readSecretPathValue(
  state: Readonly<JsonObject>,
  secretPath: string,
): { readonly ok: true; readonly value: JsonValue | undefined } | { readonly ok: false } {
  const segments = secretPath.split('.');
  let current: JsonValue | undefined = state;

  for (const segment of segments) {
    if (segment.length === 0 || FORBIDDEN_PATH_SEGMENTS.has(segment)) {
      return { ok: false };
    }
    if (
      current === undefined ||
      current === null ||
      typeof current !== 'object' ||
      Array.isArray(current) ||
      !isPlainObject(current)
    ) {
      return { ok: true, value: undefined };
    }
    if (!Object.hasOwn(current, segment)) {
      return { ok: true, value: undefined };
    }
    current = current[segment];
  }

  return { ok: true, value: current };
}

/**
 * Built-in `reveal_secret` mechanic: evaluates an optional Pratt `conditionExpr` against
 * the full host-side `worldState` (including `visibility: 'secret'` fields) and discloses
 * the requested secret fact only when the condition holds.
 */
export function runRevealSecretMechanic(
  rawParams: Readonly<JsonObject>,
  context: Readonly<MechanicExecutionContext>,
): MechanicHandlerResult {
  const parsed = revealSecretParamsSchema.safeParse(rawParams);
  if (!parsed.success) {
    return {
      unlocked: false,
      error: parsed.error.issues.map((issue) => issue.message).join('; '),
    };
  }

  const { secretPath, conditionExpr } = parsed.data;

  if (conditionExpr !== undefined && conditionExpr.trim().length > 0) {
    const evalRes = evaluateWhen(conditionExpr, {
      state: context.worldState,
      turn: context.turn,
    });
    if (!evalRes.ok) {
      return {
        unlocked: false,
        secretPath,
        reason: evalRes.code,
        detail: evalRes.detail,
      };
    }
    if (!evalRes.matched) {
      return {
        unlocked: false,
        secretPath,
      };
    }
  }

  const lookup = readSecretPathValue(context.worldState, secretPath);
  if (!lookup.ok) {
    return {
      unlocked: false,
      secretPath,
      reason: 'FORBIDDEN_PATH',
    };
  }

  if (lookup.value === undefined) {
    return {
      unlocked: false,
      secretPath,
      missing: true,
    };
  }

  return {
    unlocked: true,
    secretPath,
    value: lookup.value,
  };
}
