import {
  BUILTIN_CAPABILITY_IDS,
  type CapabilityConfigValue,
  type CharacterDef,
  characterToLayer,
  DomainError,
  type FoldedLayerComposition,
  foldLayerStack,
  type LayerId,
  type LayerProvenanceEntry,
  type LayerSectionMode,
  type LayerSectionPatch,
  type LayerTriggerPatch,
  linearizeLayerIncludes,
  type OverlayPatchDef,
  overlayToLayer,
  type PromptLayerDef,
  parseLayerId,
  type ScenarioDef,
  scenarioToLayer,
  type WorldDef,
  worldToLayer,
} from '@virtualism/shared';
import { createObservableStore, type ObservableSnapshot } from '../../../shared/store.ts';

export const DRAFT_TWEAK_LAYER_ID: LayerId = parseLayerId('canvas-draft-tweak');

export const TIER0_DYNAMIC_MACRO_REGEX = /\{\{\s*(time|date|random|dice|roll|state\b)[^}]*\}\}/i;

export type Tier0GateViolation =
  | {
      readonly kind: 'has-when-predicate';
      readonly blockId: string;
      readonly when: string;
    }
  | {
      readonly kind: 'has-dynamic-macro';
      readonly blockId: string;
      readonly matchedMacro: string;
    };

export type Tier0GateResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly violation: Tier0GateViolation };

/**
 * Pure static macro and predicate gate protecting Tier 0 from KV cache busting.
 */
export function validateTier0Eligibility(
  blockId: string,
  content: string,
  when?: string,
): Tier0GateResult {
  if (when !== undefined && when.trim().length > 0) {
    return {
      ok: false,
      violation: {
        kind: 'has-when-predicate',
        blockId,
        when: when.trim(),
      },
    };
  }
  const macroMatch = TIER0_DYNAMIC_MACRO_REGEX.exec(content);
  if (macroMatch !== null) {
    return {
      ok: false,
      violation: {
        kind: 'has-dynamic-macro',
        blockId,
        matchedMacro: macroMatch[0],
      },
    };
  }
  return { ok: true };
}

export interface LayerFoldError {
  readonly code: string;
  readonly message: string;
}

export interface LegacyAssetsLiftingInput {
  readonly worlds?: readonly WorldDef[];
  readonly characters?: readonly CharacterDef[];
  readonly scenarios?: readonly ScenarioDef[];
  readonly overlays?: readonly OverlayPatchDef[];
}

export interface DraftTweakState {
  readonly sections: Readonly<Record<string, LayerSectionPatch | null>>;
  readonly triggers: Readonly<Record<string, LayerTriggerPatch | null>>;
  readonly capabilities: Readonly<Record<string, CapabilityConfigValue>>;
}

export interface SaveTweakLayerInput {
  readonly id: LayerId;
  readonly title: string;
  readonly summary?: string;
  readonly version?: string;
}

export interface LayerAlgebraWorkbenchState {
  readonly catalog: readonly PromptLayerDef[];
  /**
   * Homogeneous explicit Layer Stack in bottom-to-top Override Order (`[]` = Monoid Identity `Id`).
   * Every explicit layer is an equal peer with zero "base vs overlay" privilege.
   */
  readonly entryLayerIds: readonly LayerId[];
  /** Maps each `includes`-expanded layer ID to the parent layer IDs in the active DAG that reference it. */
  readonly includedBy: Readonly<Record<LayerId, readonly LayerId[]>>;
  readonly linearizedLayers: readonly PromptLayerDef[];
  readonly draftTweak: DraftTweakState;
  readonly hasDraftChanges: boolean;
  readonly folded: FoldedLayerComposition;
  readonly removedSections: readonly LayerProvenanceEntry[];
  readonly removedTriggers: readonly LayerProvenanceEntry[];
  readonly estimatedPrefixTokens: number;
  readonly hostCompiledTier0?: string;
  readonly foldError?: LayerFoldError;
  readonly gateRejection?: Tier0GateViolation;
  readonly revision: number;
}

export interface LayerAlgebraWorkbenchStore extends ObservableSnapshot<LayerAlgebraWorkbenchState> {
  loadCatalog(layers: readonly PromptLayerDef[], initialEntryStack?: readonly LayerId[]): void;
  setEntryStack(layerIds: readonly LayerId[]): void;
  pushLayer(layerId: LayerId): void;
  removeLayer(layerId: LayerId): void;
  /**
   * Reorders any explicit layer in `entryLayerIds`:
   * `'up'` raises precedence (moves later in `entryLayerIds`, closer to stack top -> wins);
   * `'down'` lowers precedence (moves earlier in `entryLayerIds`, closer to stack bottom).
   */
  moveLayer(layerId: LayerId, direction: 'up' | 'down'): void;
  /** Empties `entryLayerIds` to `[]` (the Layer Monoid unit `Id`: 0 sections, 0 tools, pure native chat). */
  clearStack(): void;
  upsertSectionPatch(
    sectionId: string,
    patch: Readonly<{
      order?: number;
      title?: string;
      mode?: LayerSectionMode;
      content: string;
    }>,
  ): boolean;
  suppressSection(sectionId: string): void;
  restoreSection(sectionId: string): void;
  toggleCapability(capabilityId: string, enabled: boolean): void;
  upsertTriggerPatch(sectionTriggerId: string, patch: Readonly<LayerTriggerPatch>): void;
  suppressTrigger(triggerId: string): void;
  restoreTrigger(triggerId: string): void;
  resetDraftTweaks(): void;
  clearGateRejection(): void;
  applyHostPreview(estimatedPrefixTokens: number, compiledTier0: string): void;
  buildTweakLayerDef(input: Readonly<SaveTweakLayerInput>): PromptLayerDef | undefined;
}

const EMPTY_DRAFT_TWEAK: DraftTweakState = {
  sections: {},
  triggers: {},
  capabilities: {},
};

const EMPTY_FOLDED: FoldedLayerComposition = foldLayerStack([]);

/**
 * Deterministic client-side token estimate when host `layers/previewStack` has not
 * yet returned or is unavailable in offline test stubs.
 */
export function estimateFoldedPrefixTokens(folded: Readonly<FoldedLayerComposition>): number {
  let chars = 0;
  for (const section of folded.sections) {
    chars += section.id.length + (section.title?.length ?? 0) + section.content.length + 24;
  }
  if (Object.hasOwn(folded.capabilities, BUILTIN_CAPABILITY_IDS.dramaXml)) {
    chars += 420;
  }
  if (Object.hasOwn(folded.capabilities, BUILTIN_CAPABILITY_IDS.a2ui)) {
    chars += 520;
  }
  if (folded.openings.length > 0) {
    chars += 80;
  }
  return chars > 0 ? Math.ceil(chars / 3.5) : 0;
}

/**
 * Lifts legacy `WorldDef`, `CharacterDef`, `ScenarioDef`, and `OverlayPatchDef` assets
 * into homogeneous `PromptLayerDef` instances using `@virtualism/shared` canonical adapters.
 */
export function synthesizeLayersFromLegacyAssets(
  input: Readonly<LegacyAssetsLiftingInput>,
): readonly PromptLayerDef[] {
  const byId = new Map<LayerId, PromptLayerDef>();
  const register = (layer: PromptLayerDef): void => {
    if (!byId.has(layer.id)) {
      byId.set(layer.id, layer);
    }
  };

  for (const world of input.worlds ?? []) {
    register(worldToLayer(world));
  }
  for (const character of input.characters ?? []) {
    register(characterToLayer(character));
  }
  for (const scenario of input.scenarios ?? []) {
    register(scenarioToLayer(scenario));
  }
  for (const overlay of input.overlays ?? []) {
    register(overlayToLayer(overlay));
  }
  return [...byId.values()];
}

function hasAnyDraftChanges(draft: Readonly<DraftTweakState>): boolean {
  return (
    Object.keys(draft.sections).length > 0 ||
    Object.keys(draft.triggers).length > 0 ||
    Object.keys(draft.capabilities).length > 0
  );
}

function materializeDraftLayer(
  draft: Readonly<DraftTweakState>,
  id: LayerId,
  title: string,
  version = '1.0.0',
  summary?: string,
): PromptLayerDef {
  return {
    id,
    version,
    title,
    ...(summary !== undefined && summary.trim().length > 0 ? { summary: summary.trim() } : {}),
    archetype: 'tweak',
    ...(Object.keys(draft.sections).length > 0 ? { sections: draft.sections } : {}),
    ...(Object.keys(draft.triggers).length > 0 ? { triggers: draft.triggers } : {}),
    ...(Object.keys(draft.capabilities).length > 0 ? { capabilities: draft.capabilities } : {}),
  };
}

function pickInitialEntryStack(catalog: readonly PromptLayerDef[]): readonly LayerId[] {
  const preferred = catalog.find(
    (layer) => layer.archetype === 'story' || layer.archetype === 'persona',
  );
  const chosen = preferred ?? catalog[0];
  return chosen !== undefined ? [chosen.id] : [];
}

function normalizeEntryStack(
  candidateIds: readonly LayerId[],
  byId: ReadonlyMap<LayerId, PromptLayerDef>,
): readonly LayerId[] {
  const seen = new Set<LayerId>();
  const result: LayerId[] = [];
  for (const id of candidateIds) {
    if (byId.has(id) && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

function computeIncludedByMap(
  linearizedLayers: readonly PromptLayerDef[],
): Readonly<Record<LayerId, readonly LayerId[]>> {
  const activeIds = new Set<LayerId>(linearizedLayers.map((l) => l.id));
  const map: Record<LayerId, LayerId[]> = {};
  for (const parent of linearizedLayers) {
    for (const depId of parent.includes ?? []) {
      if (!activeIds.has(depId)) {
        continue;
      }
      const list = map[depId] ?? [];
      if (!list.includes(parent.id)) {
        list.push(parent.id);
      }
      map[depId] = list;
    }
  }
  return map;
}

function computeWorkbenchSnapshot(
  catalog: readonly PromptLayerDef[],
  rawEntryIds: readonly LayerId[],
  draftTweak: DraftTweakState,
  revision: number,
  gateRejection?: Tier0GateViolation,
): LayerAlgebraWorkbenchState {
  const byId = new Map<LayerId, PromptLayerDef>();
  for (const layer of catalog) {
    byId.set(layer.id, layer);
  }

  const entryLayerIds = normalizeEntryStack(rawEntryIds, byId);
  let linearizedLayers: readonly PromptLayerDef[] = [];
  let foldError: LayerFoldError | undefined;

  if (entryLayerIds.length > 0) {
    try {
      linearizedLayers = linearizeLayerIncludes(entryLayerIds, (id) => byId.get(id));
    } catch (cause) {
      if (cause instanceof DomainError) {
        foldError = { code: cause.code, message: cause.message };
      } else {
        foldError = {
          code: 'LAYER_FOLD_ERROR',
          message: cause instanceof Error ? cause.message : String(cause),
        };
      }
      linearizedLayers = entryLayerIds
        .map((id) => byId.get(id))
        .filter((item): item is PromptLayerDef => item !== undefined);
    }
  }

  const includedBy = computeIncludedByMap(linearizedLayers);
  const draftDirty = hasAnyDraftChanges(draftTweak);
  const layersToFold = draftDirty
    ? [...linearizedLayers, materializeDraftLayer(draftTweak, DRAFT_TWEAK_LAYER_ID, 'Canvas Draft')]
    : linearizedLayers;

  const folded = layersToFold.length > 0 ? foldLayerStack(layersToFold) : EMPTY_FOLDED;
  const removedSections = Object.values(folded.provenance.sections).filter(
    (entry) => !entry.active,
  );
  const removedTriggers = Object.values(folded.provenance.triggers).filter(
    (entry) => !entry.active,
  );

  return {
    catalog,
    entryLayerIds,
    includedBy,
    linearizedLayers,
    draftTweak,
    hasDraftChanges: draftDirty,
    folded,
    removedSections,
    removedTriggers,
    estimatedPrefixTokens: estimateFoldedPrefixTokens(folded),
    ...(foldError !== undefined ? { foldError } : {}),
    ...(gateRejection !== undefined ? { gateRejection } : {}),
    revision,
  };
}

/**
 * React-free homogeneous Layer Algebra workbench store powering `PromptLanesBoardWidget`.
 * Every explicitly stacked layer in `entryLayerIds` is an equal peer; `[]` represents the
 * Monoid unit `Id` (0 sections, 0 triggers, 0 tools -> pure native LLM conversation).
 */
export function createLayerAlgebraStore(): LayerAlgebraWorkbenchStore {
  const initial: LayerAlgebraWorkbenchState = {
    catalog: [],
    entryLayerIds: [],
    includedBy: {},
    linearizedLayers: [],
    draftTweak: EMPTY_DRAFT_TWEAK,
    hasDraftChanges: false,
    folded: EMPTY_FOLDED,
    removedSections: [],
    removedTriggers: [],
    estimatedPrefixTokens: 0,
    revision: 0,
  };

  const store = createObservableStore<LayerAlgebraWorkbenchState>(initial);
  let hasInitializedStack = false;

  const recompute = (
    next: Readonly<{
      catalog?: readonly PromptLayerDef[];
      entryLayerIds?: readonly LayerId[];
      draftTweak?: DraftTweakState;
      gateRejection?: Tier0GateViolation | undefined;
    }>,
  ): void => {
    const prev = store.getSnapshot();
    const catalog = next.catalog ?? prev.catalog;
    const entryLayerIds = next.entryLayerIds ?? prev.entryLayerIds;
    const draftTweak = next.draftTweak ?? prev.draftTweak;
    const gateRejection = Object.hasOwn(next, 'gateRejection') ? next.gateRejection : undefined;

    store.set(
      computeWorkbenchSnapshot(
        catalog,
        entryLayerIds,
        draftTweak,
        prev.revision + 1,
        gateRejection,
      ),
    );
  };

  return {
    getSnapshot(): LayerAlgebraWorkbenchState {
      return store.getSnapshot();
    },

    subscribe(listener: () => void): () => void {
      return store.subscribe(listener);
    },

    loadCatalog(layers: readonly PromptLayerDef[], initialEntryStack?: readonly LayerId[]): void {
      const prev = store.getSnapshot();
      const byId = new Map<LayerId, PromptLayerDef>();
      for (const layer of layers) {
        byId.set(layer.id, layer);
      }

      let nextStack: readonly LayerId[];
      if (initialEntryStack !== undefined) {
        nextStack = normalizeEntryStack(initialEntryStack, byId);
        hasInitializedStack = true;
      } else if (hasInitializedStack) {
        nextStack = normalizeEntryStack(prev.entryLayerIds, byId);
      } else if (layers.length > 0) {
        nextStack = pickInitialEntryStack(layers);
        hasInitializedStack = true;
      } else {
        nextStack = [];
      }

      recompute({
        catalog: [...layers],
        entryLayerIds: nextStack,
        draftTweak: prev.draftTweak,
        gateRejection: undefined,
      });
    },

    setEntryStack(layerIds: readonly LayerId[]): void {
      hasInitializedStack = true;
      recompute({
        entryLayerIds: layerIds,
        draftTweak: EMPTY_DRAFT_TWEAK,
        gateRejection: undefined,
      });
    },

    pushLayer(layerId: LayerId): void {
      const prev = store.getSnapshot();
      if (!prev.catalog.some((layer) => layer.id === layerId)) {
        return;
      }
      hasInitializedStack = true;
      const withoutTarget = prev.entryLayerIds.filter((id) => id !== layerId);
      recompute({
        entryLayerIds: [...withoutTarget, layerId],
        gateRejection: undefined,
      });
    },

    removeLayer(layerId: LayerId): void {
      const prev = store.getSnapshot();
      if (!prev.entryLayerIds.includes(layerId)) {
        return;
      }
      hasInitializedStack = true;
      recompute({
        entryLayerIds: prev.entryLayerIds.filter((id) => id !== layerId),
        gateRejection: undefined,
      });
    },

    moveLayer(layerId: LayerId, direction: 'up' | 'down'): void {
      const prev = store.getSnapshot();
      const idx = prev.entryLayerIds.indexOf(layerId);
      if (idx === -1) {
        return;
      }
      // Higher index in `entryLayerIds` = later in Load Order = visually higher in stack (Last-Write-Wins).
      const targetIdx = direction === 'up' ? idx + 1 : idx - 1;
      if (targetIdx < 0 || targetIdx >= prev.entryLayerIds.length) {
        return;
      }
      const nextIds = [...prev.entryLayerIds];
      const current = nextIds[idx];
      const swap = nextIds[targetIdx];
      if (current === undefined || swap === undefined) {
        return;
      }
      nextIds[idx] = swap;
      nextIds[targetIdx] = current;
      recompute({
        entryLayerIds: nextIds,
        gateRejection: undefined,
      });
    },

    clearStack(): void {
      hasInitializedStack = true;
      recompute({
        entryLayerIds: [],
        draftTweak: EMPTY_DRAFT_TWEAK,
        gateRejection: undefined,
      });
    },

    upsertSectionPatch(sectionId, patch): boolean {
      const cleanId = sectionId.trim();
      if (cleanId.length === 0) {
        return false;
      }
      const gate = validateTier0Eligibility(cleanId, patch.content);
      if (!gate.ok) {
        recompute({ gateRejection: gate.violation });
        return false;
      }
      const prev = store.getSnapshot();
      const normalizedPatch: LayerSectionPatch = {
        ...(patch.order !== undefined ? { order: patch.order } : {}),
        ...(patch.title !== undefined && patch.title.trim().length > 0
          ? { title: patch.title.trim() }
          : {}),
        ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
        content: patch.content,
      };
      recompute({
        draftTweak: {
          ...prev.draftTweak,
          sections: {
            ...prev.draftTweak.sections,
            [cleanId]: normalizedPatch,
          },
        },
        gateRejection: undefined,
      });
      return true;
    },

    suppressSection(sectionId: string): void {
      const prev = store.getSnapshot();
      recompute({
        draftTweak: {
          ...prev.draftTweak,
          sections: {
            ...prev.draftTweak.sections,
            [sectionId]: null,
          },
        },
        gateRejection: undefined,
      });
    },

    restoreSection(sectionId: string): void {
      const prev = store.getSnapshot();
      if (!Object.hasOwn(prev.draftTweak.sections, sectionId)) {
        return;
      }
      const nextSections: Record<string, LayerSectionPatch | null> = {
        ...prev.draftTweak.sections,
      };
      delete nextSections[sectionId];
      recompute({
        draftTweak: {
          ...prev.draftTweak,
          sections: nextSections,
        },
        gateRejection: undefined,
      });
    },

    toggleCapability(capabilityId: string, enabled: boolean): void {
      const prev = store.getSnapshot();
      const baseFolded =
        prev.linearizedLayers.length > 0 ? foldLayerStack(prev.linearizedLayers) : EMPTY_FOLDED;
      const baseActive = Object.hasOwn(baseFolded.capabilities, capabilityId);
      const nextCaps: Record<string, CapabilityConfigValue> = {
        ...prev.draftTweak.capabilities,
      };
      if (enabled === baseActive) {
        delete nextCaps[capabilityId];
      } else {
        nextCaps[capabilityId] = enabled;
      }
      recompute({
        draftTweak: {
          ...prev.draftTweak,
          capabilities: nextCaps,
        },
        gateRejection: undefined,
      });
    },

    upsertTriggerPatch(triggerId: string, patch: Readonly<LayerTriggerPatch>): void {
      const cleanId = triggerId.trim();
      if (cleanId.length === 0) {
        return;
      }
      const prev = store.getSnapshot();
      recompute({
        draftTweak: {
          ...prev.draftTweak,
          triggers: {
            ...prev.draftTweak.triggers,
            [cleanId]: { ...patch },
          },
        },
        gateRejection: undefined,
      });
    },

    suppressTrigger(triggerId: string): void {
      const prev = store.getSnapshot();
      recompute({
        draftTweak: {
          ...prev.draftTweak,
          triggers: {
            ...prev.draftTweak.triggers,
            [triggerId]: null,
          },
        },
        gateRejection: undefined,
      });
    },

    restoreTrigger(triggerId: string): void {
      const prev = store.getSnapshot();
      if (!Object.hasOwn(prev.draftTweak.triggers, triggerId)) {
        return;
      }
      const nextTriggers: Record<string, LayerTriggerPatch | null> = {
        ...prev.draftTweak.triggers,
      };
      delete nextTriggers[triggerId];
      recompute({
        draftTweak: {
          ...prev.draftTweak,
          triggers: nextTriggers,
        },
        gateRejection: undefined,
      });
    },

    resetDraftTweaks(): void {
      recompute({
        draftTweak: EMPTY_DRAFT_TWEAK,
        gateRejection: undefined,
      });
    },

    clearGateRejection(): void {
      const prev = store.getSnapshot();
      if (prev.gateRejection === undefined) {
        return;
      }
      const { gateRejection: _cleared, ...rest } = prev;
      store.set({
        ...rest,
        revision: prev.revision + 1,
      });
    },

    applyHostPreview(estimatedPrefixTokens: number, compiledTier0: string): void {
      const prev = store.getSnapshot();
      if (
        prev.estimatedPrefixTokens === estimatedPrefixTokens &&
        prev.hostCompiledTier0 === compiledTier0
      ) {
        return;
      }
      store.set({
        ...prev,
        estimatedPrefixTokens,
        hostCompiledTier0: compiledTier0,
        revision: prev.revision + 1,
      });
    },

    buildTweakLayerDef(input: Readonly<SaveTweakLayerInput>): PromptLayerDef | undefined {
      const prev = store.getSnapshot();
      if (!prev.hasDraftChanges) {
        return undefined;
      }
      const cleanTitle = input.title.trim() || input.id;
      return materializeDraftLayer(
        prev.draftTweak,
        input.id,
        cleanTitle,
        input.version ?? '1.0.0',
        input.summary,
      );
    },
  };
}
