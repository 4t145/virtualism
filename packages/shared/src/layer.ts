import {
  type CharacterId,
  compareUtf16,
  DomainError,
  isPlainObject,
  type JsonObject,
  type LayerId,
  parseLayerId,
} from './ids.ts';
import {
  applyKeyedListPatch,
  type CharacterDef,
  type CharacterPersonaDef,
  type CharacterPresentationDef,
  type KeyedListPatch,
  mergeStateContract,
  type OverlayPatchDef,
  type RawCharacterPresentationDef,
  type ScenarioDef,
  type ScenarioOpeningDef,
  type StateContractDef,
  type StateContractPatchDef,
  type WorldDef,
} from './manifest.ts';

export const DEFAULT_LAYER_SECTION_ORDER = 500;
export const DEFAULT_LAYER_TRIGGER_ORDER = 500;

export const BUILTIN_CAPABILITY_IDS = {
  dramaXml: 'drama-xml',
  mechanics: 'mechanics',
  a2ui: 'a2ui',
  multiActor: 'multi-actor',
} as const;

export type BuiltinCapabilityId =
  (typeof BUILTIN_CAPABILITY_IDS)[keyof typeof BUILTIN_CAPABILITY_IDS];

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'prototype', 'constructor']);

export type LayerArchetype = 'persona' | 'lore' | 'rules' | 'preset' | 'story' | 'tweak' | 'recipe';

export type LayerSectionMode = 'replace' | 'append' | 'prepend';

export interface LayerSectionPatch {
  readonly order?: number;
  readonly title?: string;
  readonly mode?: LayerSectionMode;
  readonly content: string;
  /** Optional actor isolation tag: in multi-actor mode, mounted exclusively into that actor's child session. */
  readonly actor?: CharacterId;
}

export interface SecondaryAnchorsDef {
  readonly mode: 'all' | 'none';
  readonly keywords: readonly string[];
}

export interface TriggerLifecycleDef {
  readonly stickyTurns?: number;
  readonly cooldownTurns?: number;
  readonly inclusionGroup?: { readonly group: string; readonly priority: number };
}

export interface LayerTriggerPatch {
  readonly order?: number;
  readonly content?: string;
  /** Hard boolean state predicate. Vetoed before scoring when false; `null` clears inherited guard. */
  readonly guard?: string | null;
  /** Exact proper-noun / phrase anchors matched deterministically via Aho-Corasick. */
  readonly anchors?: readonly string[];
  readonly secondaryAnchors?: SecondaryAnchorsDef | null;
  /** Natural-language semantic & BM25 trigger cue (`null` clears inherited cue; falls back to `content` when absent). */
  readonly cue?: string | null;
  readonly scanWindowTurns?: number;
  readonly allowRecursion?: boolean;
  readonly lifecycle?: TriggerLifecycleDef | null;
  /** Distinguishes associative lore/memory blocks from pure condition/directive rules in tail XML tags. */
  readonly channel?: 'lore' | 'rule';
  readonly actor?: CharacterId;
}

export interface ResolvedLayerSection {
  readonly id: string;
  readonly order: number;
  readonly title?: string;
  readonly content: string;
  readonly actor?: CharacterId;
}

export interface ResolvedLayerTrigger {
  readonly id: string;
  readonly order: number;
  readonly content: string;
  readonly guard?: string;
  readonly anchors: readonly string[];
  readonly secondaryAnchors?: SecondaryAnchorsDef;
  readonly cue?: string;
  readonly scanWindowTurns?: number;
  readonly allowRecursion?: boolean;
  readonly lifecycle?: TriggerLifecycleDef;
  readonly channel: 'lore' | 'rule';
  readonly actor?: CharacterId;
}

export type CapabilityConfigValue = boolean | JsonObject;

export interface LayerActorProfile {
  readonly id: CharacterId;
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly presentation: CharacterPresentationDef;
}

export interface RawLayerActorProfile {
  readonly id: CharacterId;
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly presentation: RawCharacterPresentationDef;
}

export interface PlayerPersonaDef {
  readonly name: string;
  readonly description?: string;
}

export interface PromptLayerDef {
  readonly id: LayerId;
  readonly version: string;
  readonly title: string;
  readonly summary?: string;
  readonly archetype?: LayerArchetype;
  readonly includes?: readonly LayerId[];
  readonly sections?: Readonly<Record<string, LayerSectionPatch | null>>;
  readonly triggers?: Readonly<Record<string, LayerTriggerPatch | null>>;
  readonly state?: StateContractPatchDef;
  readonly capabilities?: Readonly<Record<string, CapabilityConfigValue>>;
  readonly openings?: KeyedListPatch<ScenarioOpeningDef>;
  readonly actors?: Readonly<Record<CharacterId, LayerActorProfile | null>>;
  readonly playerPersona?: PlayerPersonaDef | null;
}

/** Pre-CAS on-disk layer representation before relative actor media paths are rewritten to `CasAssetUri`. */
export interface RawPromptLayerDef extends Omit<PromptLayerDef, 'actors'> {
  readonly actors?: Readonly<Record<CharacterId, RawLayerActorProfile | null>>;
}

export type LayerProvenanceAction =
  | 'insert'
  | 'replace'
  | 'append'
  | 'prepend'
  | 'patch'
  | 'remove';

export interface LayerProvenanceStep {
  readonly layerId: LayerId;
  readonly action: LayerProvenanceAction;
}

export interface LayerProvenanceEntry {
  readonly key: string;
  readonly originLayerId: LayerId;
  readonly winningLayerId: LayerId;
  readonly active: boolean;
  readonly steps: readonly LayerProvenanceStep[];
}

export interface LayerProvenanceReport {
  readonly sections: Readonly<Record<string, LayerProvenanceEntry>>;
  readonly triggers: Readonly<Record<string, LayerProvenanceEntry>>;
  readonly stateFields: Readonly<Record<string, LayerProvenanceEntry>>;
  readonly capabilities: Readonly<Record<string, LayerProvenanceEntry>>;
}

export type VirtualismCoreToolName = 'commit_turn_effects' | 'render_a2ui' | 'resolve_mechanic';

export interface FoldedLayerComposition {
  readonly layerOrder: readonly LayerId[];
  readonly sections: readonly ResolvedLayerSection[];
  readonly triggers: readonly ResolvedLayerTrigger[];
  /** Undefined when no layer contributes any active state fields or non-empty initial values. */
  readonly stateContract?: StateContractDef;
  readonly initialWorldState: JsonObject;
  readonly hasStateTracking: boolean;
  readonly capabilities: Readonly<Record<string, true | JsonObject>>;
  /** Core tools emerging strictly from active capabilities and state contract (`[]` for pure 1v1 companion chat). */
  readonly activeToolNames: readonly VirtualismCoreToolName[];
  readonly openings: readonly ScenarioOpeningDef[];
  readonly actors: Readonly<Record<CharacterId, LayerActorProfile>>;
  readonly playerPersona?: PlayerPersonaDef;
  readonly provenance: LayerProvenanceReport;
}

/**
 * Returns the unit element `Id` of the Layer Monoid `(PromptLayerDef, ∘, Id)`:
 * 0 sections, 0 triggers, 0 state fields, 0 capabilities -> pure natural LLM chat.
 */
export function createIdentityLayer(id: LayerId = parseLayerId('identity')): PromptLayerDef {
  return {
    id,
    version: '1.0.0',
    title: 'Identity Layer',
  };
}

/**
 * Expands `entryIds` across `includes` edges via deterministic Post-Order DFS with
 * first-visit deduplication. Dependencies always precede dependents, while sibling
 * order follows explicit list position (zero cross-package magic priority numbers).
 *
 * @throws {DomainError} `LAYER_NOT_FOUND` when any referenced layer is missing.
 * @throws {DomainError} `LAYER_INCLUDE_CYCLE` when an `includes` cycle is detected.
 */
export function linearizeLayerIncludes(
  entryIds: readonly LayerId[],
  lookup: (id: LayerId) => PromptLayerDef | undefined,
): readonly PromptLayerDef[] {
  const visited = new Set<LayerId>();
  const visiting = new Set<LayerId>();
  const stackTrace: LayerId[] = [];
  const ordered: PromptLayerDef[] = [];

  function visit(id: LayerId): void {
    if (visited.has(id)) {
      return;
    }
    if (visiting.has(id)) {
      const cycleStart = stackTrace.indexOf(id);
      const chain = [...stackTrace.slice(Math.max(0, cycleStart)), id].join(' -> ');
      throw new DomainError('LAYER_INCLUDE_CYCLE', `Layer includes cycle detected: ${chain}`);
    }

    const layer = lookup(id);
    if (layer === undefined) {
      throw new DomainError('LAYER_NOT_FOUND', `Referenced layer "${id}" was not found`);
    }

    visiting.add(id);
    stackTrace.push(id);
    for (const depId of layer.includes ?? []) {
      visit(depId);
    }
    stackTrace.pop();
    visiting.delete(id);

    visited.add(id);
    ordered.push(layer);
  }

  for (const rootId of entryIds) {
    visit(rootId);
  }

  return ordered;
}

function recordProvenance(
  table: Record<string, LayerProvenanceEntry>,
  key: string,
  layerId: LayerId,
  action: LayerProvenanceAction,
  active: boolean,
): void {
  const prev = table[key];
  if (prev === undefined) {
    table[key] = {
      key,
      originLayerId: layerId,
      winningLayerId: layerId,
      active,
      steps: [{ layerId, action }],
    };
    return;
  }
  table[key] = {
    key,
    originLayerId: prev.originLayerId,
    winningLayerId: layerId,
    active,
    steps: [...prev.steps, { layerId, action }],
  };
}

/**
 * Folds an ordered bottom-to-top stack `[L_1, ..., L_n]` under the Layer Monoid algebra,
 * tracking full per-item provenance lineage and deriving emergent tool requirements.
 */
export function foldLayerStack(orderedLayers: readonly PromptLayerDef[]): FoldedLayerComposition {
  const sectionMap = new Map<string, ResolvedLayerSection>();
  const triggerMap = new Map<string, ResolvedLayerTrigger>();
  const activeCaps: Record<string, true | JsonObject> = {};
  const actorsMap: Record<CharacterId, LayerActorProfile> = {};

  let stateAcc: StateContractDef | undefined;
  let openingsAcc: readonly ScenarioOpeningDef[] = [];
  let playerPersonaAcc: PlayerPersonaDef | undefined;

  const sectionProv: Record<string, LayerProvenanceEntry> = {};
  const triggerProv: Record<string, LayerProvenanceEntry> = {};
  const stateFieldProv: Record<string, LayerProvenanceEntry> = {};
  const capProv: Record<string, LayerProvenanceEntry> = {};

  for (const layer of orderedLayers) {
    // 1. Fold static prefix sections
    if (layer.sections !== undefined) {
      for (const [secId, patch] of Object.entries(layer.sections)) {
        if (FORBIDDEN_KEYS.has(secId) || !Object.hasOwn(layer.sections, secId)) {
          continue;
        }
        if (patch === null) {
          sectionMap.delete(secId);
          recordProvenance(sectionProv, secId, layer.id, 'remove', false);
          continue;
        }
        const existing = sectionMap.get(secId);
        const mode: LayerSectionMode = patch.mode ?? 'replace';
        let nextContent = patch.content;
        let provAction: LayerProvenanceAction = existing === undefined ? 'insert' : 'replace';

        if (existing !== undefined) {
          if (mode === 'append') {
            nextContent =
              existing.content.length > 0 && patch.content.length > 0
                ? `${existing.content}\n${patch.content}`
                : `${existing.content}${patch.content}`;
            provAction = 'append';
          } else if (mode === 'prepend') {
            nextContent =
              patch.content.length > 0 && existing.content.length > 0
                ? `${patch.content}\n${existing.content}`
                : `${patch.content}${existing.content}`;
            provAction = 'prepend';
          }
        }

        const nextOrder = patch.order ?? existing?.order ?? DEFAULT_LAYER_SECTION_ORDER;
        const nextTitle = patch.title ?? existing?.title;
        const nextActor = patch.actor ?? existing?.actor;

        sectionMap.set(secId, {
          id: secId,
          order: nextOrder,
          ...(nextTitle !== undefined ? { title: nextTitle } : {}),
          content: nextContent,
          ...(nextActor !== undefined ? { actor: nextActor } : {}),
        });
        recordProvenance(sectionProv, secId, layer.id, provAction, true);
      }
    }

    // 2. Fold ephemeral triggers (associative lore/memories + predicate rules/traits)
    if (layer.triggers !== undefined) {
      for (const [trigId, patch] of Object.entries(layer.triggers)) {
        if (FORBIDDEN_KEYS.has(trigId) || !Object.hasOwn(layer.triggers, trigId)) {
          continue;
        }
        if (patch === null) {
          triggerMap.delete(trigId);
          recordProvenance(triggerProv, trigId, layer.id, 'remove', false);
          continue;
        }
        const existing = triggerMap.get(trigId);
        const nextOrder = patch.order ?? existing?.order ?? DEFAULT_LAYER_TRIGGER_ORDER;
        const nextContent = patch.content ?? existing?.content ?? '';
        const nextGuard = patch.guard === null ? undefined : (patch.guard ?? existing?.guard);
        const nextAnchors = patch.anchors ?? existing?.anchors ?? [];
        const nextSecondary =
          patch.secondaryAnchors === null
            ? undefined
            : (patch.secondaryAnchors ?? existing?.secondaryAnchors);
        const nextCue = patch.cue === null ? undefined : (patch.cue ?? existing?.cue);
        const nextScanWindow = patch.scanWindowTurns ?? existing?.scanWindowTurns;
        const nextRecursion = patch.allowRecursion ?? existing?.allowRecursion;
        const nextLifecycle =
          patch.lifecycle === null ? undefined : (patch.lifecycle ?? existing?.lifecycle);
        const nextActor = patch.actor ?? existing?.actor;
        const inferredChannel: 'lore' | 'rule' =
          patch.channel ??
          existing?.channel ??
          (nextAnchors.length === 0 && nextCue === undefined && nextGuard !== undefined
            ? 'rule'
            : 'lore');

        triggerMap.set(trigId, {
          id: trigId,
          order: nextOrder,
          content: nextContent,
          ...(nextGuard !== undefined ? { guard: nextGuard } : {}),
          anchors: nextAnchors,
          ...(nextSecondary !== undefined ? { secondaryAnchors: nextSecondary } : {}),
          ...(nextCue !== undefined ? { cue: nextCue } : {}),
          ...(nextScanWindow !== undefined ? { scanWindowTurns: nextScanWindow } : {}),
          ...(nextRecursion !== undefined ? { allowRecursion: nextRecursion } : {}),
          ...(nextLifecycle !== undefined ? { lifecycle: nextLifecycle } : {}),
          channel: inferredChannel,
          ...(nextActor !== undefined ? { actor: nextActor } : {}),
        });
        recordProvenance(
          triggerProv,
          trigId,
          layer.id,
          existing === undefined ? 'insert' : 'patch',
          true,
        );
      }
    }

    // 3. Fold homomorphic state contract & initial state
    if (layer.state !== undefined) {
      if (layer.state.fieldsPatch !== undefined) {
        for (const [fieldKey, fieldVal] of Object.entries(layer.state.fieldsPatch)) {
          if (FORBIDDEN_KEYS.has(fieldKey) || !Object.hasOwn(layer.state.fieldsPatch, fieldKey)) {
            continue;
          }
          if (fieldVal === null) {
            recordProvenance(stateFieldProv, fieldKey, layer.id, 'remove', false);
          } else {
            const existed = stateAcc !== undefined && Object.hasOwn(stateAcc.fields, fieldKey);
            recordProvenance(
              stateFieldProv,
              fieldKey,
              layer.id,
              existed ? 'replace' : 'insert',
              true,
            );
          }
        }
      }
      stateAcc = mergeStateContract(stateAcc, layer.state);
    }

    // 4. Fold Cordis capability activations/suppressions
    if (layer.capabilities !== undefined) {
      for (const [capId, capVal] of Object.entries(layer.capabilities)) {
        if (FORBIDDEN_KEYS.has(capId) || !Object.hasOwn(layer.capabilities, capId)) {
          continue;
        }
        if (capVal === false) {
          delete activeCaps[capId];
          recordProvenance(capProv, capId, layer.id, 'remove', false);
          continue;
        }
        const prev = activeCaps[capId];
        if (capVal === true) {
          activeCaps[capId] = prev !== undefined ? prev : true;
        } else if (isPlainObject(capVal)) {
          activeCaps[capId] =
            prev !== undefined && prev !== true ? { ...prev, ...capVal } : { ...capVal };
        }
        recordProvenance(capProv, capId, layer.id, prev === undefined ? 'insert' : 'patch', true);
      }
    }

    // 5. Fold openings, actor visual profiles, and player persona
    if (layer.openings !== undefined) {
      openingsAcc = applyKeyedListPatch(openingsAcc, layer.openings);
    }

    if (layer.actors !== undefined) {
      for (const [, actorVal] of Object.entries(layer.actors)) {
        if (actorVal === undefined) {
          continue;
        }
        if (actorVal !== null) {
          actorsMap[actorVal.id] = actorVal;
        }
      }
      for (const [rawActorKey, actorVal] of Object.entries(layer.actors)) {
        if (
          !FORBIDDEN_KEYS.has(rawActorKey) &&
          Object.hasOwn(layer.actors, rawActorKey) &&
          actorVal === null
        ) {
          Reflect.deleteProperty(actorsMap, rawActorKey);
        }
      }
    }

    if (layer.playerPersona !== undefined) {
      playerPersonaAcc = layer.playerPersona === null ? undefined : layer.playerPersona;
    }
  }

  const sortedSections = [...sectionMap.values()].sort((a, b) =>
    a.order !== b.order ? a.order - b.order : compareUtf16(a.id, b.id),
  );

  const sortedTriggers = [...triggerMap.values()]
    .filter((t) => t.content.length > 0)
    .sort((a, b) => (a.order !== b.order ? a.order - b.order : compareUtf16(a.id, b.id)));

  const hasNonEmptyState =
    stateAcc !== undefined &&
    (Object.keys(stateAcc.fields).length > 0 || Object.keys(stateAcc.initialState).length > 0);
  const resolvedStateContract = hasNonEmptyState ? stateAcc : undefined;
  const initialWorldState: JsonObject = resolvedStateContract?.initialState ?? {};

  // Emergent orthogonal tool scoping:
  // - `commit_turn_effects` emerges strictly from non-empty world state tracking
  // - `render_a2ui` emerges strictly from `a2ui` capability
  // - `resolve_mechanic` emerges strictly from `mechanics` capability
  const activeToolNames: VirtualismCoreToolName[] = [];
  if (hasNonEmptyState) {
    activeToolNames.push('commit_turn_effects');
  }
  if (Object.hasOwn(activeCaps, BUILTIN_CAPABILITY_IDS.a2ui)) {
    activeToolNames.push('render_a2ui');
  }
  if (Object.hasOwn(activeCaps, BUILTIN_CAPABILITY_IDS.mechanics)) {
    activeToolNames.push('resolve_mechanic');
  }

  return {
    layerOrder: orderedLayers.map((l) => l.id),
    sections: sortedSections,
    triggers: sortedTriggers,
    ...(resolvedStateContract !== undefined ? { stateContract: resolvedStateContract } : {}),
    initialWorldState,
    hasStateTracking: hasNonEmptyState,
    capabilities: activeCaps,
    activeToolNames,
    openings: openingsAcc,
    actors: actorsMap,
    ...(playerPersonaAcc !== undefined ? { playerPersona: playerPersonaAcc } : {}),
    provenance: {
      sections: sectionProv,
      triggers: triggerProv,
      stateFields: stateFieldProv,
      capabilities: capProv,
    },
  };
}

// ---------------------------------------------------------------------------
// Canonical Lifting Adapters (World / Character / Scenario / Overlay -> Layer)
// ---------------------------------------------------------------------------

export function worldSectionKey(worldId: string, blockId: string): string {
  return `world:${worldId}:${blockId}`;
}

export function characterPersonaSectionKey(characterId: string): string {
  return `character:${characterId}`;
}

export function loreTriggerKey(entryId: string): string {
  return `lore:${entryId}`;
}

export function ruleTriggerKey(ruleId: string): string {
  return `rule:${ruleId}`;
}

export function characterTraitTriggerKey(characterId: string, traitId: string): string {
  return `trait:${characterId}:${traitId}`;
}

function formatCharacterPersonaText(persona: Readonly<CharacterPersonaDef>): string {
  const parts: string[] = [persona.coreIdentity];
  if (persona.speechStyle !== undefined && persona.speechStyle.length > 0) {
    parts.push(`Speech style: ${persona.speechStyle}`);
  }
  if (persona.dialogueExamples !== undefined && persona.dialogueExamples.length > 0) {
    const formattedExamples = persona.dialogueExamples
      .map((dialog) => dialog.map((line) => `${line.speaker}: ${line.text}`).join('\n'))
      .join('\n---\n');
    parts.push(`Dialogue examples:\n${formattedExamples}`);
  }
  return parts.join('\n\n');
}

export function worldToLayer(
  world: Readonly<WorldDef>,
  options?: Readonly<{ layerId?: LayerId }>,
): PromptLayerDef {
  const sections: Record<string, LayerSectionPatch> = {};
  for (const block of world.tier0Blocks) {
    sections[worldSectionKey(world.id, block.id)] = {
      order: 200 + block.order,
      ...(block.title !== undefined ? { title: block.title } : {}),
      content: block.content,
    };
  }

  const triggers: Record<string, LayerTriggerPatch> = {};
  for (const entry of world.loreEntries) {
    triggers[loreTriggerKey(entry.id)] = {
      order: entry.order,
      content: entry.content,
      ...(entry.trigger.keywords !== undefined ? { anchors: entry.trigger.keywords } : {}),
      ...(entry.trigger.secondary !== undefined
        ? { secondaryAnchors: entry.trigger.secondary }
        : {}),
      ...(entry.trigger.when !== undefined ? { guard: entry.trigger.when } : {}),
      ...(entry.trigger.scanWindowTurns !== undefined
        ? { scanWindowTurns: entry.trigger.scanWindowTurns }
        : {}),
      ...(entry.trigger.allowRecursion !== undefined
        ? { allowRecursion: entry.trigger.allowRecursion }
        : {}),
      ...(entry.lifecycle !== undefined ? { lifecycle: entry.lifecycle } : {}),
      channel: 'lore',
    };
  }
  for (const rule of world.ruleBlocks) {
    triggers[ruleTriggerKey(rule.id)] = {
      order: rule.order,
      content: rule.content,
      guard: rule.when,
      channel: 'rule',
    };
  }

  return {
    id: options?.layerId ?? parseLayerId(world.id),
    version: world.version,
    title: world.title,
    ...(world.summary !== undefined ? { summary: world.summary } : {}),
    archetype: 'lore',
    ...(Object.keys(sections).length > 0 ? { sections } : {}),
    ...(Object.keys(triggers).length > 0 ? { triggers } : {}),
    ...(world.stateContract !== undefined
      ? {
          state: {
            fieldsPatch: world.stateContract.fields,
            initialStateMerge: world.stateContract.initialState,
          },
        }
      : {}),
  };
}

export function characterToLayer(
  character: Readonly<CharacterDef>,
  options?: Readonly<{ layerId?: LayerId; sectionOrder?: number }>,
): PromptLayerDef {
  const sections: Record<string, LayerSectionPatch> = {
    [characterPersonaSectionKey(character.id)]: {
      order: options?.sectionOrder ?? 300,
      title: character.name,
      content: formatCharacterPersonaText(character.persona),
      actor: character.id,
    },
  };

  const triggers: Record<string, LayerTriggerPatch> = {};
  for (const trait of character.dynamicTraits ?? []) {
    triggers[characterTraitTriggerKey(character.id, trait.id)] = {
      order: trait.order,
      content: trait.content,
      guard: trait.when,
      channel: 'rule',
      actor: character.id,
    };
  }

  return {
    id: options?.layerId ?? parseLayerId(character.id),
    version: character.version,
    title: character.name,
    archetype: 'persona',
    sections,
    ...(Object.keys(triggers).length > 0 ? { triggers } : {}),
    ...(character.stateExtension !== undefined
      ? {
          state: {
            fieldsPatch: character.stateExtension.fields,
            initialStateMerge: character.stateExtension.initialState,
          },
        }
      : {}),
    actors: {
      [character.id]: {
        id: character.id,
        name: character.name,
        ...(character.aliases !== undefined ? { aliases: character.aliases } : {}),
        presentation: character.presentation,
      },
    },
  };
}

export function scenarioToLayer(
  scenario: Readonly<ScenarioDef>,
  options?: Readonly<{
    layerId?: LayerId;
    worldLayerId?: LayerId;
    characterLayerIds?: readonly LayerId[];
  }>,
): PromptLayerDef {
  const includes: LayerId[] = [];
  if (scenario.worldId !== undefined) {
    includes.push(options?.worldLayerId ?? parseLayerId(scenario.worldId));
  }
  const charLayerIds =
    options?.characterLayerIds ?? scenario.characterIds.map((c) => parseLayerId(c));
  for (const cid of charLayerIds) {
    if (!includes.includes(cid)) {
      includes.push(cid);
    }
  }

  const capabilities: Record<string, CapabilityConfigValue> = {
    [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
    [BUILTIN_CAPABILITY_IDS.mechanics]: true,
  };
  if (scenario.options?.enableGenerativeA2UI === true) {
    capabilities[BUILTIN_CAPABILITY_IDS.a2ui] = true;
  }
  if (scenario.mode === 'multi-agent') {
    capabilities[BUILTIN_CAPABILITY_IDS.multiActor] =
      scenario.options?.maxActorsPerPlayerTurn !== undefined
        ? { maxActorsPerPlayerTurn: scenario.options.maxActorsPerPlayerTurn }
        : true;
  }

  return {
    id: options?.layerId ?? parseLayerId(scenario.id),
    version: scenario.version,
    title: scenario.title,
    archetype: 'story',
    ...(includes.length > 0 ? { includes } : {}),
    capabilities,
    ...(scenario.openings.length > 0 ? { openings: { upsert: scenario.openings } } : {}),
    ...(scenario.playerPersona !== undefined ? { playerPersona: scenario.playerPersona } : {}),
  };
}

export function overlayToLayer(
  overlay: Readonly<OverlayPatchDef>,
  options?: Readonly<{ layerId?: LayerId }>,
): PromptLayerDef {
  const sections: Record<string, LayerSectionPatch | null> = {};
  const triggers: Record<string, LayerTriggerPatch | null> = {};
  const capabilities: Record<string, CapabilityConfigValue> = {};
  let stateAcc: StateContractPatchDef | undefined;
  let openingsPatch: KeyedListPatch<ScenarioOpeningDef> | undefined;
  let playerPersona: PlayerPersonaDef | undefined;

  for (const patch of overlay.patches) {
    if (patch.targetKind === 'world') {
      for (const removeId of patch.tier0Blocks?.removeIds ?? []) {
        sections[worldSectionKey(patch.targetId, removeId)] = null;
      }
      for (const block of patch.tier0Blocks?.upsert ?? []) {
        sections[worldSectionKey(patch.targetId, block.id)] = {
          order: 200 + block.order,
          ...(block.title !== undefined ? { title: block.title } : {}),
          content: block.content,
        };
      }
      for (const removeId of patch.loreEntries?.removeIds ?? []) {
        triggers[loreTriggerKey(removeId)] = null;
      }
      for (const entry of patch.loreEntries?.upsert ?? []) {
        triggers[loreTriggerKey(entry.id)] = {
          order: entry.order,
          content: entry.content,
          ...(entry.trigger.keywords !== undefined ? { anchors: entry.trigger.keywords } : {}),
          ...(entry.trigger.secondary !== undefined
            ? { secondaryAnchors: entry.trigger.secondary }
            : {}),
          ...(entry.trigger.when !== undefined ? { guard: entry.trigger.when } : {}),
          ...(entry.trigger.scanWindowTurns !== undefined
            ? { scanWindowTurns: entry.trigger.scanWindowTurns }
            : {}),
          ...(entry.trigger.allowRecursion !== undefined
            ? { allowRecursion: entry.trigger.allowRecursion }
            : {}),
          ...(entry.lifecycle !== undefined ? { lifecycle: entry.lifecycle } : {}),
          channel: 'lore',
        };
      }
      for (const removeId of patch.ruleBlocks?.removeIds ?? []) {
        triggers[ruleTriggerKey(removeId)] = null;
      }
      for (const rule of patch.ruleBlocks?.upsert ?? []) {
        triggers[ruleTriggerKey(rule.id)] = {
          order: rule.order,
          content: rule.content,
          guard: rule.when,
          channel: 'rule',
        };
      }
      if (patch.stateContract !== undefined) {
        const merged = mergeStateContract(
          stateAcc !== undefined
            ? {
                fields: Object.fromEntries(
                  Object.entries(stateAcc.fieldsPatch ?? {}).flatMap(([k, v]) =>
                    v !== null && v !== undefined ? [[k, v]] : [],
                  ),
                ),
                initialState: stateAcc.initialStateMerge ?? {},
              }
            : undefined,
          patch.stateContract,
        );
        stateAcc = {
          fieldsPatch: {
            ...(stateAcc?.fieldsPatch ?? {}),
            ...(patch.stateContract.fieldsPatch ?? {}),
          },
          ...(merged !== undefined ? { initialStateMerge: merged.initialState } : {}),
        };
      }
    } else if (patch.targetKind === 'character') {
      if (patch.personaPatch?.coreIdentity !== undefined) {
        sections[characterPersonaSectionKey(patch.targetId)] = {
          ...(patch.name !== undefined ? { title: patch.name } : {}),
          content: patch.personaPatch.coreIdentity,
          actor: patch.targetId,
        };
      }
      for (const removeId of patch.dynamicTraits?.removeIds ?? []) {
        triggers[characterTraitTriggerKey(patch.targetId, removeId)] = null;
      }
      for (const trait of patch.dynamicTraits?.upsert ?? []) {
        triggers[characterTraitTriggerKey(patch.targetId, trait.id)] = {
          order: trait.order,
          content: trait.content,
          guard: trait.when,
          channel: 'rule',
          actor: patch.targetId,
        };
      }
      if (patch.stateExtension !== undefined) {
        stateAcc = {
          fieldsPatch: {
            ...(stateAcc?.fieldsPatch ?? {}),
            ...(patch.stateExtension.fieldsPatch ?? {}),
          },
          ...(patch.stateExtension.initialStateMerge !== undefined
            ? {
                initialStateMerge: {
                  ...(stateAcc?.initialStateMerge ?? {}),
                  ...patch.stateExtension.initialStateMerge,
                },
              }
            : stateAcc?.initialStateMerge !== undefined
              ? { initialStateMerge: stateAcc.initialStateMerge }
              : {}),
        };
      }
    } else {
      if (patch.optionsPatch?.enableGenerativeA2UI !== undefined) {
        capabilities[BUILTIN_CAPABILITY_IDS.a2ui] = patch.optionsPatch.enableGenerativeA2UI;
      }
      if (patch.openings !== undefined) {
        openingsPatch = patch.openings;
      }
      if (patch.playerPersona !== undefined) {
        playerPersona = patch.playerPersona;
      }
    }
  }

  return {
    id: options?.layerId ?? parseLayerId(overlay.id),
    version: overlay.version,
    title: overlay.title,
    archetype: 'tweak',
    ...(Object.keys(sections).length > 0 ? { sections } : {}),
    ...(Object.keys(triggers).length > 0 ? { triggers } : {}),
    ...(stateAcc !== undefined ? { state: stateAcc } : {}),
    ...(Object.keys(capabilities).length > 0 ? { capabilities } : {}),
    ...(openingsPatch !== undefined ? { openings: openingsPatch } : {}),
    ...(playerPersona !== undefined ? { playerPersona } : {}),
  };
}
