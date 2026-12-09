import { characterIdSchema, jsonObjectSchema } from './ids/schemas.ts';
import {
  type CharacterId,
  compareUtf16,
  DomainError,
  isPlainObject,
  type JsonObject,
  type JsonValue,
  type LayerId,
  parseLayerId,
} from './ids.ts';
import {
  type CharacterPresentationDef,
  characterPresentationSchema,
  mergeStateContract,
  narrativeSegmentSchema,
  type StateContractDef,
  type StateContractPatchDef,
} from './manifest.ts';
import type { NarrativeSegment } from './narrative-xml.ts';

export const DEFAULT_LAYER_SECTION_ORDER = 500;
export const DEFAULT_LAYER_TRIGGER_ORDER = 500;
export const DEFAULT_LAYER_OPENING_ORDER = 500;

export const BUILTIN_CAPABILITY_IDS = {
  dramaXml: 'drama-xml',
  mechanics: 'mechanics',
  a2ui: 'a2ui',
  multiActor: 'multi-actor',
  cast: 'cast',
  openings: 'openings',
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

export interface CastActorProfile {
  readonly id: CharacterId;
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly presentation: CharacterPresentationDef;
}

export interface PlayerPersonaDef {
  readonly name: string;
  readonly description?: string;
}

export interface CastCapabilityData {
  readonly actors: Readonly<Record<CharacterId, CastActorProfile>>;
  readonly playerPersona?: PlayerPersonaDef;
}

export interface LayerOpeningDef {
  readonly id: string;
  readonly order?: number;
  readonly title: string;
  readonly segments: readonly NarrativeSegment[];
  readonly stateOverrides?: JsonObject;
}

export interface OpeningsCapabilityConfig {
  readonly items?: Readonly<Record<string, LayerOpeningDef | null>>;
}

export interface PromptLayerDef {
  readonly id: LayerId;
  readonly version: string;
  readonly title: string;
  readonly summary?: string;
  readonly archetype?: LayerArchetype;
  readonly playable?: boolean;
  readonly includes?: readonly LayerId[];
  readonly sections?: Readonly<Record<string, LayerSectionPatch | null>>;
  readonly triggers?: Readonly<Record<string, LayerTriggerPatch | null>>;
  readonly state?: StateContractPatchDef;
  readonly capabilities?: Readonly<Record<string, CapabilityConfigValue | null>>;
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
  readonly provenance: LayerProvenanceReport;
}

export interface LayerPrimitiveCounts {
  readonly sectionsUpsert: number;
  readonly sectionsRemove: number;
  readonly triggersUpsert: number;
  readonly triggersRemove: number;
  readonly stateFields: number;
  readonly capabilitiesEnable: number;
  readonly capabilitiesDisable: number;
  readonly includes: number;
}

export interface LayerPrimitiveInspection {
  readonly hasSections: boolean;
  readonly hasTriggers: boolean;
  readonly hasState: boolean;
  readonly hasCapabilities: boolean;
  readonly hasIncludes: boolean;
  readonly counts: LayerPrimitiveCounts;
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
 * Pure RFC 7396 recursive JSON Merge Patch for domain-agnostic capability config folding:
 * `null` property values delete nested keys; plain objects merge recursively; arrays and
 * primitives replace atomically.
 */
function mergeJsonMergePatch(
  target: Readonly<JsonObject>,
  patch: Readonly<JsonObject>,
): JsonObject {
  const next: Record<string, JsonValue> = {};
  for (const [k, v] of Object.entries(target)) {
    if (!FORBIDDEN_KEYS.has(k) && Object.hasOwn(target, k)) {
      next[k] = v;
    }
  }
  for (const [k, v] of Object.entries(patch)) {
    if (FORBIDDEN_KEYS.has(k) || !Object.hasOwn(patch, k)) {
      continue;
    }
    if (v === null) {
      delete next[k];
      continue;
    }
    if (isPlainObject(v)) {
      const prevVal = next[k];
      const baseObj: JsonObject = isPlainObject(prevVal) ? (prevVal as JsonObject) : {};
      next[k] = mergeJsonMergePatch(baseObj, v as JsonObject);
    } else {
      next[k] = v;
    }
  }
  return next;
}

/**
 * Folds an ordered bottom-to-top stack `[L_1, ..., L_n]` under the 4-primitive Layer Monoid
 * algebra (`sections`, `triggers`, `state`, `capabilities`), tracking full per-item provenance
 * lineage and deriving emergent tool requirements.
 */
export function foldLayerStack(orderedLayers: readonly PromptLayerDef[]): FoldedLayerComposition {
  const sectionMap = new Map<string, ResolvedLayerSection>();
  const triggerMap = new Map<string, ResolvedLayerTrigger>();
  const activeCaps: Record<string, true | JsonObject> = {};

  let stateAcc: StateContractDef | undefined;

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
      const touchedStateKeys = new Set<string>();
      if (layer.state.fieldsPatch !== undefined) {
        for (const [fieldKey, fieldVal] of Object.entries(layer.state.fieldsPatch)) {
          if (FORBIDDEN_KEYS.has(fieldKey) || !Object.hasOwn(layer.state.fieldsPatch, fieldKey)) {
            continue;
          }
          touchedStateKeys.add(fieldKey);
          if (fieldVal === null) {
            recordProvenance(stateFieldProv, fieldKey, layer.id, 'remove', false);
          } else {
            const existed =
              stateAcc !== undefined &&
              (Object.hasOwn(stateAcc.fields, fieldKey) ||
                Object.hasOwn(stateAcc.initialState, fieldKey));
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
      if (layer.state.initialStateMerge !== undefined) {
        for (const [stateKey, stateVal] of Object.entries(layer.state.initialStateMerge)) {
          if (
            FORBIDDEN_KEYS.has(stateKey) ||
            !Object.hasOwn(layer.state.initialStateMerge, stateKey) ||
            touchedStateKeys.has(stateKey)
          ) {
            continue;
          }
          const hasSchema = stateAcc !== undefined && Object.hasOwn(stateAcc.fields, stateKey);
          const hasInitial =
            stateAcc !== undefined && Object.hasOwn(stateAcc.initialState, stateKey);
          if (stateVal === null) {
            recordProvenance(
              stateFieldProv,
              stateKey,
              layer.id,
              hasSchema ? 'patch' : 'remove',
              hasSchema,
            );
          } else {
            recordProvenance(
              stateFieldProv,
              stateKey,
              layer.id,
              hasSchema || hasInitial ? 'patch' : 'insert',
              true,
            );
          }
        }
      }
      stateAcc = mergeStateContract(stateAcc, layer.state);
    }

    // 4. Universal homomorphic RFC-7396 capability folding
    if (layer.capabilities !== undefined) {
      for (const [capId, capVal] of Object.entries(layer.capabilities)) {
        if (FORBIDDEN_KEYS.has(capId) || !Object.hasOwn(layer.capabilities, capId)) {
          continue;
        }
        if (capVal === false || capVal === null) {
          delete activeCaps[capId];
          recordProvenance(capProv, capId, layer.id, 'remove', false);
          continue;
        }
        const prev = activeCaps[capId];
        if (capVal === true) {
          activeCaps[capId] = isPlainObject(prev) ? prev : true;
          recordProvenance(
            capProv,
            capId,
            layer.id,
            prev === undefined ? 'insert' : 'replace',
            true,
          );
        } else if (isPlainObject(capVal)) {
          const baseObj: JsonObject = isPlainObject(prev) ? prev : {};
          activeCaps[capId] = mergeJsonMergePatch(baseObj, capVal);
          recordProvenance(capProv, capId, layer.id, prev === undefined ? 'insert' : 'patch', true);
        }
      }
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
  // (`cast` and `openings` capabilities never inject LLM tools.)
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
    provenance: {
      sections: sectionProv,
      triggers: triggerProv,
      stateFields: stateFieldProv,
      capabilities: capProv,
    },
  };
}

// ---------------------------------------------------------------------------
// Typed Capability Readers & Geometric Primitive Inspection Helpers
// ---------------------------------------------------------------------------

/**
 * Extracts validated `actors` and optional `playerPersona` from `capabilities['cast']`.
 * Tolerates partial/unfolded patch objects by ignoring incomplete entries safely.
 */
export function readCastCapability(
  capabilities?: Readonly<Record<string, CapabilityConfigValue | null>>,
): CastCapabilityData {
  const rawCast = capabilities?.[BUILTIN_CAPABILITY_IDS.cast];
  if (!isPlainObject(rawCast)) {
    return { actors: {} };
  }

  const actors: Record<CharacterId, CastActorProfile> = {};
  const rawActors = rawCast['actors'];
  if (isPlainObject(rawActors)) {
    for (const [rawKey, rawVal] of Object.entries(rawActors)) {
      if (
        FORBIDDEN_KEYS.has(rawKey) ||
        !Object.hasOwn(rawActors, rawKey) ||
        !isPlainObject(rawVal)
      ) {
        continue;
      }
      const rawId = rawVal['id'] !== undefined ? rawVal['id'] : rawKey;
      const idRes = characterIdSchema.safeParse(rawId);
      const nameVal = rawVal['name'];
      if (!idRes.success || typeof nameVal !== 'string' || nameVal.trim().length === 0) {
        continue;
      }

      let aliases: readonly string[] | undefined;
      if (Array.isArray(rawVal['aliases'])) {
        const filtered = rawVal['aliases'].filter(
          (item): item is string => typeof item === 'string' && item.length > 0,
        );
        aliases = filtered;
      }

      const rawPres = rawVal['presentation'];
      const presRes =
        rawPres === undefined
          ? { success: true as const, data: {} as CharacterPresentationDef }
          : characterPresentationSchema.safeParse(rawPres);
      if (!presRes.success) {
        continue;
      }

      actors[idRes.data] = {
        id: idRes.data,
        name: nameVal,
        ...(aliases !== undefined ? { aliases } : {}),
        presentation: presRes.data,
      };
    }
  }

  let playerPersona: PlayerPersonaDef | undefined;
  const rawPersona = rawCast['playerPersona'];
  if (isPlainObject(rawPersona)) {
    const nameVal = rawPersona['name'];
    if (typeof nameVal === 'string' && nameVal.trim().length > 0) {
      const descVal = rawPersona['description'];
      playerPersona = {
        name: nameVal,
        ...(typeof descVal === 'string' ? { description: descVal } : {}),
      };
    }
  }

  return {
    actors,
    ...(playerPersona !== undefined ? { playerPersona } : {}),
  };
}

/**
 * Extracts validated `LayerOpeningDef[]` from `capabilities['openings'].items`,
 * deterministically ordered by `(order ?? 500) ASC, compareUtf16(a.id, b.id) ASC`.
 */
export function readOpeningsCapability(
  capabilities?: Readonly<Record<string, CapabilityConfigValue | null>>,
): readonly LayerOpeningDef[] {
  const rawOpenings = capabilities?.[BUILTIN_CAPABILITY_IDS.openings];
  if (!isPlainObject(rawOpenings)) {
    return [];
  }
  const rawItems = rawOpenings['items'];
  if (!isPlainObject(rawItems)) {
    return [];
  }

  const parsed: LayerOpeningDef[] = [];
  for (const [rawKey, rawVal] of Object.entries(rawItems)) {
    if (FORBIDDEN_KEYS.has(rawKey) || !Object.hasOwn(rawItems, rawKey) || !isPlainObject(rawVal)) {
      continue;
    }
    const rawId = rawVal['id'] !== undefined ? rawVal['id'] : rawKey;
    const rawTitle = rawVal['title'];
    const rawSegments = rawVal['segments'];
    if (
      typeof rawId !== 'string' ||
      rawId.trim().length === 0 ||
      typeof rawTitle !== 'string' ||
      rawTitle.trim().length === 0 ||
      !Array.isArray(rawSegments)
    ) {
      continue;
    }

    const segments: NarrativeSegment[] = [];
    let validSegments = true;
    for (const seg of rawSegments) {
      const segRes = narrativeSegmentSchema.safeParse(seg);
      if (!segRes.success) {
        validSegments = false;
        break;
      }
      segments.push(segRes.data);
    }
    if (!validSegments) {
      continue;
    }

    const rawOrder = rawVal['order'];
    const order = typeof rawOrder === 'number' && Number.isFinite(rawOrder) ? rawOrder : undefined;

    let stateOverrides: JsonObject | undefined;
    if (rawVal['stateOverrides'] !== undefined) {
      const stateRes = jsonObjectSchema.safeParse(rawVal['stateOverrides']);
      if (!stateRes.success) {
        continue;
      }
      stateOverrides = stateRes.data;
    }

    parsed.push({
      id: rawId,
      ...(order !== undefined ? { order } : {}),
      title: rawTitle,
      segments,
      ...(stateOverrides !== undefined ? { stateOverrides } : {}),
    });
  }

  return parsed.sort((a, b) => {
    const orderA = a.order ?? DEFAULT_LAYER_OPENING_ORDER;
    const orderB = b.order ?? DEFAULT_LAYER_OPENING_ORDER;
    return orderA !== orderB ? orderA - orderB : compareUtf16(a.id, b.id);
  });
}

/**
 * Determines whether a layer is directly launchable as a standalone playable experience.
 * Respects explicit `layer.playable` first; otherwise returns true for `recipe` / `story`
 * archetypes or layers providing non-empty `capabilities.openings`.
 */
export function isPlayableLayer(
  layer: Readonly<PromptLayerDef>,
  foldedCapabilities?: Readonly<Record<string, CapabilityConfigValue | null>>,
): boolean {
  if (typeof layer.playable === 'boolean') {
    return layer.playable;
  }
  if (layer.archetype === 'recipe' || layer.archetype === 'story') {
    return true;
  }
  return readOpeningsCapability(foldedCapabilities ?? layer.capabilities).length > 0;
}

/**
 * Computes geometric primitive occupancy & mutation counts for a `PromptLayerDef`
 * (driving uniform 4-primitive badges in Library & Prompt Studio UI).
 */
export function inspectLayerPrimitives(layer: Readonly<PromptLayerDef>): LayerPrimitiveInspection {
  let sectionsUpsert = 0;
  let sectionsRemove = 0;
  if (layer.sections !== undefined) {
    for (const [k, v] of Object.entries(layer.sections)) {
      if (FORBIDDEN_KEYS.has(k) || !Object.hasOwn(layer.sections, k)) {
        continue;
      }
      if (v === null) {
        sectionsRemove += 1;
      } else {
        sectionsUpsert += 1;
      }
    }
  }

  let triggersUpsert = 0;
  let triggersRemove = 0;
  if (layer.triggers !== undefined) {
    for (const [k, v] of Object.entries(layer.triggers)) {
      if (FORBIDDEN_KEYS.has(k) || !Object.hasOwn(layer.triggers, k)) {
        continue;
      }
      if (v === null) {
        triggersRemove += 1;
      } else {
        triggersUpsert += 1;
      }
    }
  }

  const stateFieldKeys = new Set<string>();
  if (layer.state?.fieldsPatch !== undefined) {
    for (const k of Object.keys(layer.state.fieldsPatch)) {
      if (!FORBIDDEN_KEYS.has(k) && Object.hasOwn(layer.state.fieldsPatch, k)) {
        stateFieldKeys.add(k);
      }
    }
  }
  if (layer.state?.initialStateMerge !== undefined) {
    for (const k of Object.keys(layer.state.initialStateMerge)) {
      if (!FORBIDDEN_KEYS.has(k) && Object.hasOwn(layer.state.initialStateMerge, k)) {
        stateFieldKeys.add(k);
      }
    }
  }
  const stateFields = stateFieldKeys.size;

  let capabilitiesEnable = 0;
  let capabilitiesDisable = 0;
  if (layer.capabilities !== undefined) {
    for (const [k, v] of Object.entries(layer.capabilities)) {
      if (FORBIDDEN_KEYS.has(k) || !Object.hasOwn(layer.capabilities, k)) {
        continue;
      }
      if (v === false || v === null) {
        capabilitiesDisable += 1;
      } else {
        capabilitiesEnable += 1;
      }
    }
  }

  const includes = layer.includes?.length ?? 0;

  return {
    hasSections: sectionsUpsert + sectionsRemove > 0,
    hasTriggers: triggersUpsert + triggersRemove > 0,
    hasState: stateFields > 0,
    hasCapabilities: capabilitiesEnable + capabilitiesDisable > 0,
    hasIncludes: includes > 0,
    counts: {
      sectionsUpsert,
      sectionsRemove,
      triggersUpsert,
      triggersRemove,
      stateFields,
      capabilitiesEnable,
      capabilitiesDisable,
      includes,
    },
  };
}
