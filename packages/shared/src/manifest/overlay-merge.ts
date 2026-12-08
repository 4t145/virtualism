import { type CharacterId, compareUtf16, type ScenarioId, type WorldId } from '../ids.ts';
import type {
  CharacterDef,
  CharacterPersonaDef,
  CharacterPresentationDef,
  KeyedListPatch,
  OverlayPatchDef,
  OverlayTargetPatch,
  ScenarioDef,
  ScenarioOptionsDef,
  StateContractDef,
  StateContractPatchDef,
  StateFieldSchema,
  WorldDef,
} from '../manifest.ts';
import { mergeWorldState } from '../state-merge.ts';

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'prototype', 'constructor']);

/**
 * Applies `removeIds` then in-place `upsert` replacement / append over a keyed list.
 */
export function applyKeyedListPatch<T extends { readonly id: string }>(
  base: readonly T[],
  patch?: Readonly<KeyedListPatch<T>>,
): readonly T[] {
  if (patch === undefined) {
    return base;
  }

  const removeSet = new Set(patch.removeIds ?? []);
  const next: T[] = [];
  const indexById = new Map<string, number>();

  for (const item of base) {
    if (removeSet.has(item.id)) {
      continue;
    }
    indexById.set(item.id, next.length);
    next.push(item);
  }

  if (patch.upsert !== undefined) {
    for (const incoming of patch.upsert) {
      const existingIdx = indexById.get(incoming.id);
      if (existingIdx !== undefined) {
        next[existingIdx] = incoming;
      } else {
        indexById.set(incoming.id, next.length);
        next.push(incoming);
      }
    }
  }

  return next;
}

/**
 * Applies `KeyedListPatch` and stably orders blocks by `(order ASC, id ASC)`.
 */
export function applyOrderedKeyedListPatch<
  T extends { readonly id: string; readonly order: number },
>(base: readonly T[], patch?: Readonly<KeyedListPatch<T>>): readonly T[] {
  const merged = applyKeyedListPatch(base, patch);
  return [...merged].sort((a, b) => {
    if (a.order !== b.order) {
      return a.order - b.order;
    }
    return compareUtf16(a.id, b.id);
  });
}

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
 * Folds multiple state contracts (e.g., world contract + character extensions) into a single
 * merged contract and initial world state.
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

/**
 * Deterministically orders overlays by `(priority ASC, id ASC)`.
 */
export function sortOverlayPatches(
  overlays: readonly OverlayPatchDef[],
): readonly OverlayPatchDef[] {
  return [...overlays].sort((a, b) => {
    if (a.priority !== b.priority) {
      return a.priority - b.priority;
    }
    return compareUtf16(a.id, b.id);
  });
}

function applySingleWorldPatch(
  world: Readonly<WorldDef>,
  patch: Extract<OverlayTargetPatch, { readonly targetKind: 'world' }>,
): WorldDef {
  const nextStateContract = mergeStateContract(world.stateContract, patch.stateContract);
  const nextSummary = patch.summary !== undefined ? patch.summary : world.summary;

  return {
    id: world.id,
    version: world.version,
    title: patch.title ?? world.title,
    ...(nextSummary !== undefined ? { summary: nextSummary } : {}),
    tier0Blocks: applyOrderedKeyedListPatch(world.tier0Blocks, patch.tier0Blocks),
    loreEntries: applyOrderedKeyedListPatch(world.loreEntries, patch.loreEntries),
    ruleBlocks: applyOrderedKeyedListPatch(world.ruleBlocks, patch.ruleBlocks),
    ...(nextStateContract !== undefined ? { stateContract: nextStateContract } : {}),
  };
}

function mergePersona(
  base: Readonly<CharacterPersonaDef>,
  patch?: Readonly<Partial<CharacterPersonaDef>>,
): CharacterPersonaDef {
  if (patch === undefined) {
    return base;
  }
  const speechStyle = patch.speechStyle !== undefined ? patch.speechStyle : base.speechStyle;
  const dialogueExamples =
    patch.dialogueExamples !== undefined ? patch.dialogueExamples : base.dialogueExamples;

  return {
    coreIdentity: patch.coreIdentity ?? base.coreIdentity,
    ...(speechStyle !== undefined ? { speechStyle } : {}),
    ...(dialogueExamples !== undefined ? { dialogueExamples } : {}),
  };
}

function mergePresentation(
  base: Readonly<CharacterPresentationDef>,
  patch?: Readonly<Partial<CharacterPresentationDef>>,
): CharacterPresentationDef {
  if (patch === undefined) {
    return base;
  }
  const sprites =
    patch.sprites !== undefined ? { ...(base.sprites ?? {}), ...patch.sprites } : base.sprites;
  const accentHue = patch.accentHue !== undefined ? patch.accentHue : base.accentHue;
  const voice = patch.voice !== undefined ? patch.voice : base.voice;

  return {
    avatar: patch.avatar ?? base.avatar,
    ...(sprites !== undefined ? { sprites } : {}),
    ...(accentHue !== undefined ? { accentHue } : {}),
    ...(voice !== undefined ? { voice } : {}),
  };
}

function applySingleCharacterPatch(
  character: Readonly<CharacterDef>,
  patch: Extract<OverlayTargetPatch, { readonly targetKind: 'character' }>,
): CharacterDef {
  const nextTraits =
    patch.dynamicTraits !== undefined
      ? applyOrderedKeyedListPatch(character.dynamicTraits ?? [], patch.dynamicTraits)
      : character.dynamicTraits;
  const nextStateExtension = mergeStateContract(character.stateExtension, patch.stateExtension);

  return {
    id: character.id,
    version: character.version,
    name: patch.name ?? character.name,
    ...(character.aliases !== undefined ? { aliases: character.aliases } : {}),
    persona: mergePersona(character.persona, patch.personaPatch),
    ...(nextTraits !== undefined ? { dynamicTraits: nextTraits } : {}),
    ...(nextStateExtension !== undefined ? { stateExtension: nextStateExtension } : {}),
    presentation: mergePresentation(character.presentation, patch.presentationPatch),
  };
}

function mergeScenarioOptions(
  base?: Readonly<ScenarioOptionsDef>,
  patch?: Readonly<ScenarioOptionsDef>,
): ScenarioOptionsDef | undefined {
  if (patch === undefined) {
    return base;
  }
  const tailPlacement = patch.tailPlacement ?? base?.tailPlacement;
  const enableGenerativeA2UI = patch.enableGenerativeA2UI ?? base?.enableGenerativeA2UI;
  const maxActorsPerPlayerTurn = patch.maxActorsPerPlayerTurn ?? base?.maxActorsPerPlayerTurn;
  return {
    ...(tailPlacement !== undefined ? { tailPlacement } : {}),
    ...(enableGenerativeA2UI !== undefined ? { enableGenerativeA2UI } : {}),
    ...(maxActorsPerPlayerTurn !== undefined ? { maxActorsPerPlayerTurn } : {}),
  };
}

function applySingleScenarioPatch(
  scenario: Readonly<ScenarioDef>,
  patch: Extract<OverlayTargetPatch, { readonly targetKind: 'scenario' }>,
): ScenarioDef {
  const nextPlayerPersona =
    patch.playerPersona !== undefined ? patch.playerPersona : scenario.playerPersona;
  const nextOptions = mergeScenarioOptions(scenario.options, patch.optionsPatch);

  return {
    id: scenario.id,
    version: scenario.version,
    title: patch.title ?? scenario.title,
    mode: scenario.mode,
    ...(scenario.worldId !== undefined ? { worldId: scenario.worldId } : {}),
    characterIds: patch.characterIds ?? scenario.characterIds,
    ...(nextPlayerPersona !== undefined ? { playerPersona: nextPlayerPersona } : {}),
    openings: applyKeyedListPatch(scenario.openings, patch.openings),
    ...(nextOptions !== undefined ? { options: nextOptions } : {}),
  };
}

export function applyWorldOverlays(
  world: Readonly<WorldDef>,
  overlays: readonly OverlayPatchDef[],
): WorldDef {
  let current: WorldDef = world;
  for (const overlay of sortOverlayPatches(overlays)) {
    for (const patch of overlay.patches) {
      if (patch.targetKind === 'world' && patch.targetId === current.id) {
        current = applySingleWorldPatch(current, patch);
      }
    }
  }
  return current;
}

export function applyCharacterOverlays(
  character: Readonly<CharacterDef>,
  overlays: readonly OverlayPatchDef[],
): CharacterDef {
  let current: CharacterDef = character;
  for (const overlay of sortOverlayPatches(overlays)) {
    for (const patch of overlay.patches) {
      if (patch.targetKind === 'character' && patch.targetId === current.id) {
        current = applySingleCharacterPatch(current, patch);
      }
    }
  }
  return current;
}

export function applyScenarioOverlays(
  scenario: Readonly<ScenarioDef>,
  overlays: readonly OverlayPatchDef[],
): ScenarioDef {
  let current: ScenarioDef = scenario;
  for (const overlay of sortOverlayPatches(overlays)) {
    for (const patch of overlay.patches) {
      if (patch.targetKind === 'scenario' && patch.targetId === current.id) {
        current = applySingleScenarioPatch(current, patch);
      }
    }
  }
  return current;
}

export interface OverlayableAssetBundle {
  readonly worlds: Readonly<Record<WorldId, WorldDef>>;
  readonly characters: Readonly<Record<CharacterId, CharacterDef>>;
  readonly scenarios: Readonly<Record<ScenarioId, ScenarioDef>>;
}

/**
 * Folds an arbitrary list of overlays deterministically (`priority ASC, id ASC`) across
 * worlds, characters, and scenarios without mutating the input bundle.
 */
export function applyOverlayPatches(
  bundle: Readonly<OverlayableAssetBundle>,
  overlays: readonly OverlayPatchDef[],
): OverlayableAssetBundle {
  const sorted = sortOverlayPatches(overlays);

  const worlds: Record<WorldId, WorldDef> = { ...bundle.worlds };
  const characters: Record<CharacterId, CharacterDef> = { ...bundle.characters };
  const scenarios: Record<ScenarioId, ScenarioDef> = { ...bundle.scenarios };

  for (const overlay of sorted) {
    for (const patch of overlay.patches) {
      if (patch.targetKind === 'world') {
        const existing = worlds[patch.targetId];
        if (existing !== undefined) {
          worlds[patch.targetId] = applySingleWorldPatch(existing, patch);
        }
      } else if (patch.targetKind === 'character') {
        const existing = characters[patch.targetId];
        if (existing !== undefined) {
          characters[patch.targetId] = applySingleCharacterPatch(existing, patch);
        }
      } else {
        const existing = scenarios[patch.targetId];
        if (existing !== undefined) {
          scenarios[patch.targetId] = applySingleScenarioPatch(existing, patch);
        }
      }
    }
  }

  return { worlds, characters, scenarios };
}
