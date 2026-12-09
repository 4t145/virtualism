import type { StateContractDef, StateContractPatchDef, StateFieldSchema } from '../manifest.ts';
import { mergeWorldState } from '../state-merge.ts';

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'prototype', 'constructor']);

/**
 * Applies `fieldsPatch` (`null` deletes field; non-null replaces/adds) and merges
 * `initialStateMerge` with `{ allowSecretWrites: true }`.
 */
export function mergeStateContract(
  base: Readonly<StateContractDef> | undefined,
  patch?: Readonly<StateContractPatchDef>,
): StateContractDef | undefined {
  if (patch === undefined) {
    return base;
  }

  const nextFields: Record<string, StateFieldSchema> = {};
  if (base !== undefined) {
    for (const key of Object.keys(base.fields)) {
      if (!FORBIDDEN_KEYS.has(key) && Object.hasOwn(base.fields, key)) {
        const schema = base.fields[key];
        if (schema !== undefined) {
          nextFields[key] = schema;
        }
      }
    }
  }

  if (patch.fieldsPatch !== undefined) {
    for (const key of Object.keys(patch.fieldsPatch)) {
      if (FORBIDDEN_KEYS.has(key) || !Object.hasOwn(patch.fieldsPatch, key)) {
        continue;
      }
      const fieldPatch = patch.fieldsPatch[key];
      if (fieldPatch === null) {
        delete nextFields[key];
      } else if (fieldPatch !== undefined) {
        nextFields[key] = fieldPatch;
      }
    }
  }

  const baseInitial = base?.initialState ?? {};
  const tentativeContract: StateContractDef = {
    fields: nextFields,
    initialState: baseInitial,
  };

  const nextInitial =
    patch.initialStateMerge !== undefined
      ? mergeWorldState(baseInitial, patch.initialStateMerge, tentativeContract, {
          allowSecretWrites: true,
        }).nextState
      : baseInitial;

  return {
    fields: nextFields,
    initialState: nextInitial,
  };
}

/**
 * Folds multiple state contracts into a single merged contract and initial world state.
 */
export function mergeStateContracts(
  contracts: readonly (Readonly<StateContractDef> | undefined)[],
): StateContractDef | undefined {
  let acc: StateContractDef | undefined;
  for (const contract of contracts) {
    if (contract === undefined) {
      continue;
    }
    acc = mergeStateContract(acc, {
      fieldsPatch: contract.fields,
      initialStateMerge: contract.initialState,
    });
  }
  return acc;
}
