import {
  BUILTIN_CAPABILITY_IDS,
  type CapabilityConfigValue,
  DomainError,
  type FoldedLayerComposition,
  foldLayerStack,
  type JsonObject,
  type LayerArchetype,
  type LayerId,
  type LayerProvenanceEntry,
  type LayerSectionMode,
  type LayerSectionPatch,
  type LayerTriggerPatch,
  linearizeLayerIncludes,
  type PromptLayerDef,
  parseLayerId,
  readOpeningsCapability,
  type StateContractPatchDef,
  type StateFieldSchema,
  type VirtualismRpcRequest,
} from '@virtualism/shared';
import { createObservableStore, type ObservableSnapshot } from '../../../shared/store.ts';
import { type CapabilityTriState, defaultEnabledCapabilityValue } from './capability-editors.ts';
import {
  buildCollapsibleStackTree,
  type CrossLayerOverrideItem,
  extractCrossLayerOverrides,
  type StackTreeNode,
  type StudioPrimitiveKey,
  wouldCreateIncludeCycle,
} from './geometric-matrix.ts';
import {
  type CapabilityDiffEntry,
  computeCapabilityDiffs,
  computeSectionDiffs,
  computeSingleLayerCapabilityDiffs,
  computeSingleLayerSectionDiffs,
  computeSingleLayerStateTreeDiff,
  computeSingleLayerTriggerDiffs,
  computeStateTreeDiff,
  computeTriggerDiffs,
  EMPTY_TREE_DIFF,
  type SectionDiffEntry,
  type TreeDiffResult,
  type TriggerDiffEntry,
} from './tree-diff.ts';

export const DRAFT_TWEAK_LAYER_ID: LayerId = parseLayerId('canvas-draft-tweak');

export const TIER0_DYNAMIC_MACRO_REGEX = /\{\{\s*(time|date|random|dice|roll|state\b)[^}]*\}\}/i;

const MAX_SLUG_LENGTH = 64;
const MAX_PREFIX_LENGTH = 16;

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

/**
 * Deterministic 32-bit FNV-1a hex digest over UTF-16 code units for collision-resistant
 * slug suffixes when titles contain CJK, emoji, or non-ASCII text.
 */
function hashTitleHex(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Deterministically derives a valid `LayerId` matching `SLUG_ID_PATTERN` from an arbitrary
 * user title (including pure Chinese/CJK/emoji strings) while avoiding collisions against
 * `existingIds`.
 */
export function deriveLayerSlugId(
  title: string,
  prefix = 'recipe',
  existingIds?: Iterable<string>,
): LayerId {
  const rawPrefix = prefix
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[^a-z0-9]+|[-_]+$/g, '');
  const cleanPrefix = rawPrefix.length > 0 ? rawPrefix.slice(0, MAX_PREFIX_LENGTH) : 'recipe';

  const trimmedTitle = title.trim();
  const asciiSlug = trimmedTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const hasNonAscii = /[^\x20-\x7e]/.test(trimmedTitle);

  let base: string;
  if (trimmedTitle.length === 0) {
    base = `${cleanPrefix}-custom`;
  } else if (asciiSlug.length === 0) {
    base = `${cleanPrefix}-${hashTitleHex(trimmedTitle)}`;
  } else if (hasNonAscii) {
    const hashSuffix = hashTitleHex(trimmedTitle).slice(0, 6);
    const maxAsciiLen = Math.max(1, MAX_SLUG_LENGTH - cleanPrefix.length - hashSuffix.length - 2);
    const clippedAscii = asciiSlug.slice(0, maxAsciiLen).replace(/-+$/g, '');
    base =
      clippedAscii.length > 0
        ? `${cleanPrefix}-${clippedAscii}-${hashSuffix}`
        : `${cleanPrefix}-${hashSuffix}`;
  } else {
    const maxAsciiLen = Math.max(1, MAX_SLUG_LENGTH - cleanPrefix.length - 1);
    const clippedAscii = asciiSlug.slice(0, maxAsciiLen).replace(/-+$/g, '');
    base =
      clippedAscii.length > 0
        ? `${cleanPrefix}-${clippedAscii}`
        : `${cleanPrefix}-${hashTitleHex(trimmedTitle)}`;
  }

  const taken = existingIds !== undefined ? new Set<string>(existingIds) : new Set<string>();
  let candidate = base.slice(0, MAX_SLUG_LENGTH).replace(/[-_.]+$/g, '');
  if (candidate.length === 0) {
    candidate = cleanPrefix;
  }

  if (taken.has(candidate)) {
    for (let counter = 2; counter < 10_000; counter += 1) {
      const suffix = `-${counter}`;
      const trimmedBase = base.slice(0, MAX_SLUG_LENGTH - suffix.length).replace(/[-_.]+$/g, '');
      const next = `${trimmedBase.length > 0 ? trimmedBase : cleanPrefix}${suffix}`;
      if (!taken.has(next)) {
        candidate = next;
        break;
      }
    }
  }

  return parseLayerId(candidate);
}

export interface LayerFoldError {
  readonly code: string;
  readonly message: string;
}

export interface DraftTweakState {
  readonly sections: Readonly<Record<string, LayerSectionPatch | null>>;
  readonly triggers: Readonly<Record<string, LayerTriggerPatch | null>>;
  readonly capabilities: Readonly<Record<string, CapabilityConfigValue | null>>;
}

export interface EditingRecipeMeta {
  readonly id: LayerId;
  readonly title: string;
  readonly summary?: string;
  readonly version: string;
}

export interface SaveTweakLayerInput {
  readonly id: LayerId;
  readonly title: string;
  readonly summary?: string;
  readonly version?: string;
}

export interface SaveRecipeInput {
  readonly id: LayerId;
  readonly title: string;
  readonly summary?: string;
  readonly version?: string;
}

export type StudioFocusMode =
  | { readonly kind: 'folded' }
  | { readonly kind: 'layer'; readonly layerId: LayerId; readonly isNew: boolean };

export interface ActiveLayerEditorState {
  readonly isNew: boolean;
  readonly originalId?: LayerId;
  readonly draft: PromptLayerDef;
  readonly isDirty: boolean;
  readonly hasCustomId: boolean;
}

export interface ActiveLayerPreviewState {
  readonly linearizedLayers: readonly PromptLayerDef[];
  readonly stackBaseLayers: readonly PromptLayerDef[];
  readonly folded: FoldedLayerComposition;
  readonly inheritedFolded: FoldedLayerComposition;
  readonly stateTreeDiff: TreeDiffResult;
  readonly capabilityDiffs: readonly CapabilityDiffEntry[];
  readonly sectionDiffs: Readonly<Record<string, SectionDiffEntry>>;
  readonly triggerDiffs: Readonly<Record<string, TriggerDiffEntry>>;
  readonly estimatedPrefixTokens: number;
  readonly foldError?: LayerFoldError;
}

export interface DraftLayerMetaPatch {
  readonly id?: LayerId;
  readonly title?: string;
  readonly version?: string;
  readonly summary?: string;
  readonly archetype?: LayerArchetype;
  readonly playable?: boolean;
  readonly markCustomId?: boolean;
}

export interface SelectLayerOptions {
  readonly ensureInStack?: 'replace' | 'push' | false;
  readonly tab?: StudioPrimitiveKey;
}

export interface LayerAlgebraWorkbenchState {
  readonly catalog: readonly PromptLayerDef[];
  /**
   * Homogeneous explicit Layer Stack in bottom-to-top Override Order (`[]` = Monoid Identity `Id`).
   */
  readonly entryLayerIds: readonly LayerId[];
  /** Maps each `includes`-expanded layer ID to the parent layer IDs in the active DAG that reference it. */
  readonly includedBy: Readonly<Record<LayerId, readonly LayerId[]>>;
  readonly linearizedLayers: readonly PromptLayerDef[];
  readonly effectiveLayers: readonly PromptLayerDef[];
  readonly stackTree: readonly StackTreeNode[];
  readonly crossLayerOverrides: readonly CrossLayerOverrideItem[];
  readonly stateTreeDiff: TreeDiffResult;
  readonly capabilityDiffs: readonly CapabilityDiffEntry[];
  readonly sectionDiffs: Readonly<Record<string, SectionDiffEntry>>;
  readonly triggerDiffs: Readonly<Record<string, TriggerDiffEntry>>;
  readonly draftTweak: DraftTweakState;
  readonly hasDraftChanges: boolean;
  readonly canSaveRecipe: boolean;
  readonly editingRecipe?: EditingRecipeMeta;
  readonly isEditingRecipeDirty: boolean;
  readonly focus: StudioFocusMode;
  readonly activePrimitiveTab: StudioPrimitiveKey;
  readonly activeLayerEditor?: ActiveLayerEditorState;
  readonly activeLayerPreview?: ActiveLayerPreviewState;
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
  moveLayer(layerId: LayerId, direction: 'up' | 'down'): void;
  reorderLayer(sourceLayerId: LayerId, targetIndex: number): void;
  clearStack(): void;

  // Geometric Studio Focus & Single-Layer Authoring
  selectFoldedView(tab?: StudioPrimitiveKey): void;
  setActivePrimitiveTab(tab: StudioPrimitiveKey): void;
  startCreateNewLayer(): void;
  selectLayerForEditing(layerId: LayerId, options?: Readonly<SelectLayerOptions>): boolean;
  updateDraftMeta(patch: Readonly<DraftLayerMetaPatch>): void;
  upsertDraftSection(sectionId: string, patch: Readonly<LayerSectionPatch>): boolean;
  maskDraftSection(sectionId: string): void;
  removeDraftSectionKey(sectionId: string): void;
  upsertDraftTrigger(triggerId: string, patch: Readonly<LayerTriggerPatch>): void;
  maskDraftTrigger(triggerId: string): void;
  removeDraftTriggerKey(triggerId: string): void;
  upsertDraftStateField(fieldKey: string, schema: StateFieldSchema | null): void;
  removeDraftStateFieldKey(fieldKey: string): void;
  setDraftInitialStateMerge(initialStateMerge: JsonObject | undefined): void;
  addDraftInclude(depId: LayerId): boolean;
  removeDraftInclude(depId: LayerId): void;
  moveDraftInclude(depId: LayerId, direction: 'up' | 'down'): void;
  setDraftCapabilityMode(capId: string, mode: CapabilityTriState): void;
  setDraftCapabilityConfig(capId: string, value: CapabilityConfigValue | null): void;
  resetActiveLayerDraft(): void;
  applySavedLayer(savedLayer: PromptLayerDef): void;

  // Legacy-compatible Recipe & Stack Top-Overlay helpers
  loadRecipeForEditing(recipeId: LayerId): boolean;
  detachEditingRecipe(): void;
  applySavedRecipe(savedLayer: PromptLayerDef): void;
  applySavedTweak(savedLayer: PromptLayerDef): void;
  removeCatalogLayer(layerId: LayerId): void;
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
  buildDraftTopLayer(): PromptLayerDef | undefined;
  buildTweakLayerDef(input: Readonly<SaveTweakLayerInput>): PromptLayerDef | undefined;
  buildRecipeLayerDef(input: Readonly<SaveRecipeInput>): PromptLayerDef | undefined;
  getPreviewRpcPayload(): VirtualismRpcRequest<'layers/previewStack'>;
  getLaunchRpcPayload(openingId?: string): VirtualismRpcRequest<'sessions/createFromLayers'>;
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
  if (readOpeningsCapability(folded.capabilities).length > 0) {
    chars += 80;
  }
  return chars > 0 ? Math.ceil(chars / 3.5) : 0;
}

function hasAnyDraftChanges(draft: Readonly<DraftTweakState>): boolean {
  return (
    Object.keys(draft.sections).length > 0 ||
    Object.keys(draft.triggers).length > 0 ||
    Object.keys(draft.capabilities).length > 0
  );
}

function extractDraftFromLayer(layer: Readonly<PromptLayerDef>): DraftTweakState {
  return {
    sections: layer.sections !== undefined ? { ...layer.sections } : {},
    triggers: layer.triggers !== undefined ? { ...layer.triggers } : {},
    capabilities: layer.capabilities !== undefined ? { ...layer.capabilities } : {},
  };
}

function extractEditingMeta(layer: Readonly<PromptLayerDef>): EditingRecipeMeta {
  return {
    id: layer.id,
    title: layer.title,
    ...(layer.summary !== undefined ? { summary: layer.summary } : {}),
    version: layer.version,
  };
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (typeof value === 'object' && value !== null) {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const prop: unknown = Reflect.get(value, key);
      if (prop !== undefined) {
        sorted[key] = canonicalizeValue(prop);
      }
    }
    return sorted;
  }
  return value;
}

function isCanonicalEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonicalizeValue(a)) === JSON.stringify(canonicalizeValue(b));
}

function areLayerIdArraysEqual(a: readonly LayerId[], b: readonly LayerId[]): boolean {
  return a.length === b.length && a.every((id, idx) => id === b[idx]);
}

function normalizePromptLayer(layer: Readonly<PromptLayerDef>): PromptLayerDef {
  const cleanSummary = layer.summary?.trim();
  const hasIncludes = layer.includes !== undefined && layer.includes.length > 0;
  const hasSections = layer.sections !== undefined && Object.keys(layer.sections).length > 0;
  const hasTriggers = layer.triggers !== undefined && Object.keys(layer.triggers).length > 0;
  const hasCapabilities =
    layer.capabilities !== undefined && Object.keys(layer.capabilities).length > 0;

  let normalizedState: StateContractPatchDef | undefined;
  if (layer.state !== undefined) {
    const hasFields =
      layer.state.fieldsPatch !== undefined && Object.keys(layer.state.fieldsPatch).length > 0;
    const hasInitial =
      layer.state.initialStateMerge !== undefined &&
      Object.keys(layer.state.initialStateMerge).length > 0;
    if (hasFields || hasInitial) {
      normalizedState = {
        ...(hasFields && layer.state.fieldsPatch !== undefined
          ? { fieldsPatch: layer.state.fieldsPatch }
          : {}),
        ...(hasInitial && layer.state.initialStateMerge !== undefined
          ? { initialStateMerge: layer.state.initialStateMerge }
          : {}),
      };
    }
  }

  return {
    id: layer.id,
    version: layer.version,
    title: layer.title,
    ...(cleanSummary !== undefined && cleanSummary.length > 0 ? { summary: cleanSummary } : {}),
    ...(layer.archetype !== undefined ? { archetype: layer.archetype } : {}),
    ...(layer.playable !== undefined ? { playable: layer.playable } : {}),
    ...(hasIncludes && layer.includes !== undefined ? { includes: [...layer.includes] } : {}),
    ...(hasSections && layer.sections !== undefined ? { sections: layer.sections } : {}),
    ...(hasTriggers && layer.triggers !== undefined ? { triggers: layer.triggers } : {}),
    ...(normalizedState !== undefined ? { state: normalizedState } : {}),
    ...(hasCapabilities && layer.capabilities !== undefined
      ? { capabilities: layer.capabilities }
      : {}),
  };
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
    (layer) =>
      layer.playable === true ||
      layer.archetype === 'recipe' ||
      layer.archetype === 'story' ||
      layer.archetype === 'persona',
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

function computeActiveLayerPreview(
  editor: Readonly<ActiveLayerEditorState>,
  byId: ReadonlyMap<LayerId, PromptLayerDef>,
  activeStackLinearized: readonly PromptLayerDef[],
): ActiveLayerPreviewState {
  const includeIds = editor.draft.includes ?? [];
  let inheritedLayers: readonly PromptLayerDef[] = [];
  let foldError: LayerFoldError | undefined;

  if (includeIds.length > 0) {
    try {
      inheritedLayers = linearizeLayerIncludes(includeIds, (id) =>
        id === editor.draft.id ? editor.draft : byId.get(id),
      );
    } catch (cause) {
      if (cause instanceof DomainError) {
        foldError = { code: cause.code, message: cause.message };
      } else {
        foldError = {
          code: 'LAYER_FOLD_ERROR',
          message: cause instanceof Error ? cause.message : String(cause),
        };
      }
      inheritedLayers = includeIds
        .map((id) => byId.get(id))
        .filter((item): item is PromptLayerDef => item !== undefined);
    }
  }

  const inheritedFolded =
    inheritedLayers.length > 0 ? foldLayerStack(inheritedLayers) : EMPTY_FOLDED;
  const linearizedLayers = [...inheritedLayers, editor.draft];
  const folded = foldLayerStack(linearizedLayers);

  // When editing a layer currently sitting inside the active stack, use all layers strictly
  // below it in the linearized stack as the lower base so tree diffs show exact changes
  // against the stack's inherited state (even when the layer does not declare `includes`).
  let stackBaseLayers: readonly PromptLayerDef[] = inheritedLayers;
  if (!editor.isNew) {
    const stackIdx = activeStackLinearized.findIndex((layer) => layer.id === editor.draft.id);
    if (stackIdx > 0) {
      stackBaseLayers = activeStackLinearized.slice(0, stackIdx);
    }
  }

  const basePlusDraftFolded =
    stackBaseLayers === inheritedLayers
      ? folded
      : foldLayerStack([...stackBaseLayers, editor.draft]);
  const stateTreeDiff = computeSingleLayerStateTreeDiff(
    stackBaseLayers,
    editor.draft,
    basePlusDraftFolded.stateContract,
  );
  const capabilityDiffs = computeSingleLayerCapabilityDiffs(stackBaseLayers, editor.draft);
  const sectionDiffs = computeSingleLayerSectionDiffs(stackBaseLayers, editor.draft);
  const triggerDiffs = computeSingleLayerTriggerDiffs(stackBaseLayers, editor.draft);

  return {
    linearizedLayers,
    stackBaseLayers,
    folded,
    inheritedFolded,
    stateTreeDiff,
    capabilityDiffs,
    sectionDiffs,
    triggerDiffs,
    estimatedPrefixTokens: estimateFoldedPrefixTokens(folded),
    ...(foldError !== undefined ? { foldError } : {}),
  };
}

function computeWorkbenchSnapshot(
  catalog: readonly PromptLayerDef[],
  rawEntryIds: readonly LayerId[],
  draftTweak: DraftTweakState,
  revision: number,
  focus: StudioFocusMode,
  activePrimitiveTab: StudioPrimitiveKey,
  activeLayerEditor?: ActiveLayerEditorState,
  editingRecipe?: EditingRecipeMeta,
  gateRejection?: Tier0GateViolation,
): LayerAlgebraWorkbenchState {
  const byId = new Map<LayerId, PromptLayerDef>();
  for (const layer of catalog) {
    byId.set(layer.id, layer);
  }

  // Substitute in-memory unsaved single-layer edits into the effective lookup map so
  // switching between Single-Layer Editor and ∑ Folded View previews live edits seamlessly.
  const effectiveById = new Map<LayerId, PromptLayerDef>(byId);
  let resolvedActiveEditor: ActiveLayerEditorState | undefined = activeLayerEditor;
  if (resolvedActiveEditor !== undefined && !resolvedActiveEditor.isNew) {
    const saved =
      resolvedActiveEditor.originalId !== undefined
        ? byId.get(resolvedActiveEditor.originalId)
        : undefined;
    if (saved === undefined) {
      resolvedActiveEditor = undefined;
    } else {
      const dirty = !isCanonicalEqual(
        normalizePromptLayer(resolvedActiveEditor.draft),
        normalizePromptLayer(saved),
      );
      resolvedActiveEditor = {
        ...resolvedActiveEditor,
        isDirty: dirty,
      };
      if (dirty) {
        effectiveById.set(saved.id, resolvedActiveEditor.draft);
      }
    }
  }

  const resolvedFocus: StudioFocusMode =
    focus.kind === 'layer' && resolvedActiveEditor === undefined ? { kind: 'folded' } : focus;

  const entryLayerIds = normalizeEntryStack(rawEntryIds, effectiveById);
  let linearizedLayers: readonly PromptLayerDef[] = [];
  let foldError: LayerFoldError | undefined;

  if (entryLayerIds.length > 0) {
    try {
      linearizedLayers = linearizeLayerIncludes(entryLayerIds, (id) => effectiveById.get(id));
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
        .map((id) => effectiveById.get(id))
        .filter((item): item is PromptLayerDef => item !== undefined);
    }
  }

  const includedBy = computeIncludedByMap(linearizedLayers);
  const stackTree = buildCollapsibleStackTree(entryLayerIds, effectiveById, linearizedLayers);
  const draftDirty = hasAnyDraftChanges(draftTweak);
  const canSaveRecipe = entryLayerIds.length > 0 || draftDirty;

  let resolvedEditingRecipe: EditingRecipeMeta | undefined;
  let isEditingRecipeDirty = false;
  if (editingRecipe !== undefined) {
    const savedRecipe = byId.get(editingRecipe.id);
    if (savedRecipe !== undefined) {
      resolvedEditingRecipe = extractEditingMeta(savedRecipe);
      const savedIncludes = normalizeEntryStack(
        (savedRecipe.includes ?? []).filter((id) => id !== savedRecipe.id),
        byId,
      );
      const savedDraft = extractDraftFromLayer(savedRecipe);
      isEditingRecipeDirty =
        !areLayerIdArraysEqual(entryLayerIds, savedIncludes) ||
        !isCanonicalEqual(draftTweak, savedDraft);
    }
  }

  const topDraftId =
    resolvedEditingRecipe !== undefined && !isEditingRecipeDirty
      ? resolvedEditingRecipe.id
      : DRAFT_TWEAK_LAYER_ID;
  const topDraftTitle =
    resolvedEditingRecipe !== undefined && !isEditingRecipeDirty
      ? resolvedEditingRecipe.title
      : 'Canvas Draft';

  const topOverlayLayer = draftDirty
    ? materializeDraftLayer(draftTweak, topDraftId, topDraftTitle)
    : undefined;
  const layersToFold =
    topOverlayLayer !== undefined ? [...linearizedLayers, topOverlayLayer] : linearizedLayers;

  const folded = layersToFold.length > 0 ? foldLayerStack(layersToFold) : EMPTY_FOLDED;
  const stateTreeDiff = computeStateTreeDiff(layersToFold, folded.stateContract);
  const capabilityDiffs = computeCapabilityDiffs(layersToFold);
  const sectionDiffs = computeSectionDiffs(layersToFold);
  const triggerDiffs = computeTriggerDiffs(layersToFold);

  const crossLayerOverrides = extractCrossLayerOverrides(folded, [...effectiveById.values()], {
    stateTreeDiff,
    capabilityDiffs,
    triggerDiffs,
    ...(topOverlayLayer !== undefined && topOverlayLayer.id === DRAFT_TWEAK_LAYER_ID
      ? { draftOverlayLayerId: DRAFT_TWEAK_LAYER_ID }
      : {}),
  });

  const removedSections = Object.values(folded.provenance.sections).filter(
    (entry) => !entry.active,
  );
  const removedTriggers = Object.values(folded.provenance.triggers).filter(
    (entry) => !entry.active,
  );

  const activeLayerPreview =
    resolvedActiveEditor !== undefined
      ? computeActiveLayerPreview(resolvedActiveEditor, effectiveById, linearizedLayers)
      : undefined;

  const activeEstimatedTokens =
    resolvedFocus.kind === 'layer' && activeLayerPreview !== undefined
      ? activeLayerPreview.estimatedPrefixTokens
      : estimateFoldedPrefixTokens(folded);

  return {
    catalog,
    entryLayerIds,
    includedBy,
    linearizedLayers,
    effectiveLayers: layersToFold,
    stackTree,
    crossLayerOverrides,
    stateTreeDiff,
    capabilityDiffs,
    sectionDiffs,
    triggerDiffs,
    draftTweak,
    hasDraftChanges: draftDirty,
    canSaveRecipe,
    ...(resolvedEditingRecipe !== undefined ? { editingRecipe: resolvedEditingRecipe } : {}),
    isEditingRecipeDirty,
    focus: resolvedFocus,
    activePrimitiveTab,
    ...(resolvedActiveEditor !== undefined ? { activeLayerEditor: resolvedActiveEditor } : {}),
    ...(activeLayerPreview !== undefined ? { activeLayerPreview } : {}),
    folded,
    removedSections,
    removedTriggers,
    estimatedPrefixTokens: activeEstimatedTokens,
    ...(foldError !== undefined ? { foldError } : {}),
    ...(gateRejection !== undefined ? { gateRejection } : {}),
    revision,
  };
}

/**
 * React-free Layer Studio Workbench store powering `PromptLanesBoardWidget`.
 * Unifies multi-layer stack composition (Merged Overview with Cross-Layer Overrides) and
 * full in-place single-layer authoring across all 4 orthogonal primitives (`sections`,
 * `triggers`, `state`, `includes` & RFC-7396 `capabilities`).
 */
export function createLayerAlgebraStore(): LayerAlgebraWorkbenchStore {
  const initial: LayerAlgebraWorkbenchState = {
    catalog: [],
    entryLayerIds: [],
    includedBy: {},
    linearizedLayers: [],
    effectiveLayers: [],
    stackTree: [],
    crossLayerOverrides: [],
    stateTreeDiff: EMPTY_TREE_DIFF,
    capabilityDiffs: [],
    sectionDiffs: {},
    triggerDiffs: {},
    draftTweak: EMPTY_DRAFT_TWEAK,
    hasDraftChanges: false,
    canSaveRecipe: false,
    isEditingRecipeDirty: false,
    focus: { kind: 'folded' },
    activePrimitiveTab: 'sections',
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
      focus?: StudioFocusMode;
      activePrimitiveTab?: StudioPrimitiveKey;
      activeLayerEditor?: ActiveLayerEditorState | undefined;
      editingRecipe?: EditingRecipeMeta | undefined;
      gateRejection?: Tier0GateViolation | undefined;
    }>,
  ): void => {
    const prev = store.getSnapshot();
    const catalog = next.catalog ?? prev.catalog;
    const entryLayerIds = next.entryLayerIds ?? prev.entryLayerIds;
    const draftTweak = next.draftTweak ?? prev.draftTweak;
    const focus = next.focus ?? prev.focus;
    const activePrimitiveTab = next.activePrimitiveTab ?? prev.activePrimitiveTab;
    const activeLayerEditor = Object.hasOwn(next, 'activeLayerEditor')
      ? next.activeLayerEditor
      : prev.activeLayerEditor;
    const editingRecipe = Object.hasOwn(next, 'editingRecipe')
      ? next.editingRecipe
      : prev.editingRecipe;
    const gateRejection = Object.hasOwn(next, 'gateRejection') ? next.gateRejection : undefined;

    store.set(
      computeWorkbenchSnapshot(
        catalog,
        entryLayerIds,
        draftTweak,
        prev.revision + 1,
        focus,
        activePrimitiveTab,
        activeLayerEditor,
        editingRecipe,
        gateRejection,
      ),
    );
  };

  const mutateActiveDraft = (
    updater: (draft: PromptLayerDef) => PromptLayerDef,
    extra?: Readonly<{ hasCustomId?: boolean; focusLayerId?: LayerId }>,
  ): void => {
    const prev = store.getSnapshot();
    const editor = prev.activeLayerEditor;
    if (editor === undefined) {
      return;
    }
    const nextDraft = normalizePromptLayer(updater(editor.draft));
    const nextEditor: ActiveLayerEditorState = {
      ...editor,
      draft: nextDraft,
      isDirty: true,
      ...(extra?.hasCustomId !== undefined ? { hasCustomId: extra.hasCustomId } : {}),
    };
    const nextFocus: StudioFocusMode =
      prev.focus.kind === 'layer'
        ? {
            kind: 'layer',
            layerId: extra?.focusLayerId ?? nextDraft.id,
            isNew: editor.isNew,
          }
        : prev.focus;

    recompute({
      activeLayerEditor: nextEditor,
      focus: nextFocus,
      gateRejection: undefined,
    });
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
      let nextEditingRecipe: EditingRecipeMeta | undefined = prev.editingRecipe;
      if (initialEntryStack !== undefined) {
        nextStack = normalizeEntryStack(initialEntryStack, byId);
        nextEditingRecipe = undefined;
        hasInitializedStack = true;
      } else if (hasInitializedStack) {
        nextStack = normalizeEntryStack(prev.entryLayerIds, byId);
      } else if (layers.length > 0) {
        nextStack = pickInitialEntryStack(layers);
        hasInitializedStack = true;
      } else {
        nextStack = [];
      }

      if (nextEditingRecipe !== undefined && !byId.has(nextEditingRecipe.id)) {
        nextEditingRecipe = undefined;
      }

      recompute({
        catalog: [...layers],
        entryLayerIds: nextStack,
        draftTweak: prev.draftTweak,
        editingRecipe: nextEditingRecipe,
        gateRejection: undefined,
      });
    },

    setEntryStack(layerIds: readonly LayerId[]): void {
      hasInitializedStack = true;
      recompute({
        entryLayerIds: layerIds,
        draftTweak: EMPTY_DRAFT_TWEAK,
        editingRecipe: undefined,
        focus: { kind: 'folded' },
        gateRejection: undefined,
      });
    },

    pushLayer(layerId: LayerId): void {
      const prev = store.getSnapshot();
      if (!prev.catalog.some((layer) => layer.id === layerId)) {
        return;
      }
      if (prev.editingRecipe?.id === layerId) {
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

    reorderLayer(sourceLayerId: LayerId, targetIndex: number): void {
      const prev = store.getSnapshot();
      const sourceIndex = prev.entryLayerIds.indexOf(sourceLayerId);
      if (sourceIndex === -1 || prev.entryLayerIds.length <= 1) {
        return;
      }
      const clampedTarget = Math.max(
        0,
        Math.min(prev.entryLayerIds.length - 1, Math.trunc(targetIndex)),
      );
      if (clampedTarget === sourceIndex) {
        return;
      }
      const nextIds = [...prev.entryLayerIds];
      const [moved] = nextIds.splice(sourceIndex, 1);
      if (moved === undefined) {
        return;
      }
      nextIds.splice(clampedTarget, 0, moved);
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
        editingRecipe: undefined,
        focus: { kind: 'folded' },
        gateRejection: undefined,
      });
    },

    selectFoldedView(tab?: StudioPrimitiveKey): void {
      recompute({
        focus: { kind: 'folded' },
        ...(tab !== undefined ? { activePrimitiveTab: tab } : {}),
        gateRejection: undefined,
      });
    },

    setActivePrimitiveTab(tab: StudioPrimitiveKey): void {
      const prev = store.getSnapshot();
      if (prev.activePrimitiveTab === tab) {
        return;
      }
      recompute({ activePrimitiveTab: tab, gateRejection: undefined });
    },

    startCreateNewLayer(): void {
      const prev = store.getSnapshot();
      const existingIds = prev.catalog.map((l) => l.id);
      const id = deriveLayerSlugId('new-layer', 'layer', existingIds);
      const freshDraft: PromptLayerDef = {
        id,
        version: '1.0.0',
        title: '',
        archetype: 'persona',
        playable: false,
      };
      recompute({
        focus: { kind: 'layer', layerId: id, isNew: true },
        activePrimitiveTab: 'sections',
        activeLayerEditor: {
          isNew: true,
          draft: freshDraft,
          isDirty: true,
          hasCustomId: false,
        },
        gateRejection: undefined,
      });
    },

    selectLayerForEditing(layerId: LayerId, options?: Readonly<SelectLayerOptions>): boolean {
      const prev = store.getSnapshot();
      const target = prev.catalog.find((l) => l.id === layerId);
      if (target === undefined) {
        return false;
      }

      const reuseExistingEditor =
        prev.activeLayerEditor !== undefined &&
        !prev.activeLayerEditor.isNew &&
        prev.activeLayerEditor.originalId === layerId;

      const nextEditor: ActiveLayerEditorState = reuseExistingEditor
        ? prev.activeLayerEditor
        : {
            isNew: false,
            originalId: target.id,
            draft: structuredClone(target),
            isDirty: false,
            hasCustomId: true,
          };

      let nextEntryLayerIds = prev.entryLayerIds;
      if (options?.ensureInStack === 'replace') {
        hasInitializedStack = true;
        nextEntryLayerIds = [layerId];
      } else if (options?.ensureInStack === 'push') {
        hasInitializedStack = true;
        if (!prev.entryLayerIds.includes(layerId)) {
          nextEntryLayerIds = [...prev.entryLayerIds, layerId];
        }
      }

      recompute({
        entryLayerIds: nextEntryLayerIds,
        focus: { kind: 'layer', layerId: target.id, isNew: false },
        ...(options?.tab !== undefined ? { activePrimitiveTab: options.tab } : {}),
        activeLayerEditor: nextEditor,
        gateRejection: undefined,
      });
      return true;
    },

    updateDraftMeta(patch: Readonly<DraftLayerMetaPatch>): void {
      const prev = store.getSnapshot();
      const editor = prev.activeLayerEditor;
      if (editor === undefined) {
        return;
      }

      const nextArchetype = patch.archetype ?? editor.draft.archetype;
      const nextTitle = patch.title ?? editor.draft.title;
      let nextId = patch.id ?? editor.draft.id;
      let nextHasCustomId = patch.markCustomId ? true : editor.hasCustomId;

      if (editor.isNew && patch.id !== undefined) {
        nextHasCustomId = true;
      } else if (
        editor.isNew &&
        !nextHasCustomId &&
        patch.title !== undefined &&
        patch.title.trim().length > 0
      ) {
        const prefix = nextArchetype ?? 'layer';
        nextId = deriveLayerSlugId(
          patch.title,
          prefix,
          prev.catalog.map((l) => l.id),
        );
      }

      const nextSummary = Object.hasOwn(patch, 'summary') ? patch.summary : editor.draft.summary;
      const nextPlayable = Object.hasOwn(patch, 'playable')
        ? patch.playable
        : editor.draft.playable;

      mutateActiveDraft(
        (draft) => ({
          ...draft,
          id: editor.isNew ? nextId : draft.id,
          title: nextTitle,
          version: patch.version ?? draft.version,
          ...(nextSummary !== undefined ? { summary: nextSummary } : {}),
          ...(nextArchetype !== undefined ? { archetype: nextArchetype } : {}),
          ...(nextPlayable !== undefined ? { playable: nextPlayable } : {}),
        }),
        {
          hasCustomId: nextHasCustomId,
          focusLayerId: editor.isNew ? nextId : editor.draft.id,
        },
      );
    },

    upsertDraftSection(sectionId: string, patch: Readonly<LayerSectionPatch>): boolean {
      const cleanId = sectionId.trim();
      if (cleanId.length === 0) {
        return false;
      }
      const gate = validateTier0Eligibility(cleanId, patch.content);
      if (!gate.ok) {
        recompute({ gateRejection: gate.violation });
        return false;
      }
      const normalizedPatch: LayerSectionPatch = {
        ...(patch.order !== undefined ? { order: patch.order } : {}),
        ...(patch.title !== undefined && patch.title.trim().length > 0
          ? { title: patch.title.trim() }
          : {}),
        ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
        content: patch.content,
        ...(patch.actor !== undefined ? { actor: patch.actor } : {}),
      };
      mutateActiveDraft((draft) => ({
        ...draft,
        sections: {
          ...(draft.sections ?? {}),
          [cleanId]: normalizedPatch,
        },
      }));
      return true;
    },

    maskDraftSection(sectionId: string): void {
      const cleanId = sectionId.trim();
      if (cleanId.length === 0) {
        return;
      }
      mutateActiveDraft((draft) => ({
        ...draft,
        sections: {
          ...(draft.sections ?? {}),
          [cleanId]: null,
        },
      }));
    },

    removeDraftSectionKey(sectionId: string): void {
      mutateActiveDraft((draft) => {
        if (draft.sections === undefined || !Object.hasOwn(draft.sections, sectionId)) {
          return draft;
        }
        const nextSections: Record<string, LayerSectionPatch | null> = { ...draft.sections };
        delete nextSections[sectionId];
        const { sections: _removed, ...rest } = draft;
        return Object.keys(nextSections).length > 0 ? { ...rest, sections: nextSections } : rest;
      });
    },

    upsertDraftTrigger(triggerId: string, patch: Readonly<LayerTriggerPatch>): void {
      const cleanId = triggerId.trim();
      if (cleanId.length === 0) {
        return;
      }
      mutateActiveDraft((draft) => ({
        ...draft,
        triggers: {
          ...(draft.triggers ?? {}),
          [cleanId]: { ...patch },
        },
      }));
    },

    maskDraftTrigger(triggerId: string): void {
      const cleanId = triggerId.trim();
      if (cleanId.length === 0) {
        return;
      }
      mutateActiveDraft((draft) => ({
        ...draft,
        triggers: {
          ...(draft.triggers ?? {}),
          [cleanId]: null,
        },
      }));
    },

    removeDraftTriggerKey(triggerId: string): void {
      mutateActiveDraft((draft) => {
        if (draft.triggers === undefined || !Object.hasOwn(draft.triggers, triggerId)) {
          return draft;
        }
        const nextTriggers: Record<string, LayerTriggerPatch | null> = { ...draft.triggers };
        delete nextTriggers[triggerId];
        const { triggers: _removed, ...rest } = draft;
        return Object.keys(nextTriggers).length > 0 ? { ...rest, triggers: nextTriggers } : rest;
      });
    },

    upsertDraftStateField(fieldKey: string, schema: StateFieldSchema | null): void {
      const cleanKey = fieldKey.trim();
      if (cleanKey.length === 0) {
        return;
      }
      mutateActiveDraft((draft) => ({
        ...draft,
        state: {
          ...(draft.state ?? {}),
          fieldsPatch: {
            ...(draft.state?.fieldsPatch ?? {}),
            [cleanKey]: schema,
          },
        },
      }));
    },

    removeDraftStateFieldKey(fieldKey: string): void {
      mutateActiveDraft((draft) => {
        if (
          draft.state?.fieldsPatch === undefined ||
          !Object.hasOwn(draft.state.fieldsPatch, fieldKey)
        ) {
          return draft;
        }
        const nextFields: Record<string, StateFieldSchema | null> = { ...draft.state.fieldsPatch };
        delete nextFields[fieldKey];
        const nextState: StateContractPatchDef = {
          ...(Object.keys(nextFields).length > 0 ? { fieldsPatch: nextFields } : {}),
          ...(draft.state.initialStateMerge !== undefined
            ? { initialStateMerge: draft.state.initialStateMerge }
            : {}),
        };
        const { state: _removed, ...rest } = draft;
        return nextState.fieldsPatch !== undefined || nextState.initialStateMerge !== undefined
          ? { ...rest, state: nextState }
          : rest;
      });
    },

    setDraftInitialStateMerge(initialStateMerge: JsonObject | undefined): void {
      mutateActiveDraft((draft) => {
        const hasInitial =
          initialStateMerge !== undefined && Object.keys(initialStateMerge).length > 0;
        const nextState: StateContractPatchDef = {
          ...(draft.state?.fieldsPatch !== undefined
            ? { fieldsPatch: draft.state.fieldsPatch }
            : {}),
          ...(hasInitial && initialStateMerge !== undefined ? { initialStateMerge } : {}),
        };
        const { state: _removed, ...rest } = draft;
        return nextState.fieldsPatch !== undefined || nextState.initialStateMerge !== undefined
          ? { ...rest, state: nextState }
          : rest;
      });
    },

    addDraftInclude(depId: LayerId): boolean {
      const prev = store.getSnapshot();
      const editor = prev.activeLayerEditor;
      if (editor === undefined) {
        return false;
      }
      const byId = new Map<LayerId, PromptLayerDef>();
      for (const layer of prev.catalog) {
        byId.set(layer.id, layer);
      }
      byId.set(editor.draft.id, editor.draft);

      if (!byId.has(depId) || (editor.draft.includes ?? []).includes(depId)) {
        return false;
      }
      if (wouldCreateIncludeCycle(editor.draft.id, depId, byId)) {
        return false;
      }
      mutateActiveDraft((draft) => ({
        ...draft,
        includes: [...(draft.includes ?? []), depId],
      }));
      return true;
    },

    removeDraftInclude(depId: LayerId): void {
      mutateActiveDraft((draft) => {
        const nextIncludes = (draft.includes ?? []).filter((id) => id !== depId);
        const { includes: _removed, ...rest } = draft;
        return nextIncludes.length > 0 ? { ...rest, includes: nextIncludes } : rest;
      });
    },

    moveDraftInclude(depId: LayerId, direction: 'up' | 'down'): void {
      mutateActiveDraft((draft) => {
        const current = [...(draft.includes ?? [])];
        const idx = current.indexOf(depId);
        if (idx === -1) {
          return draft;
        }
        // Higher index in `includes` = higher priority
        const targetIdx = direction === 'up' ? idx + 1 : idx - 1;
        if (targetIdx < 0 || targetIdx >= current.length) {
          return draft;
        }
        const a = current[idx];
        const b = current[targetIdx];
        if (a === undefined || b === undefined) {
          return draft;
        }
        current[idx] = b;
        current[targetIdx] = a;
        return { ...draft, includes: current };
      });
    },

    setDraftCapabilityMode(capId: string, mode: CapabilityTriState): void {
      mutateActiveDraft((draft) => {
        const nextCaps: Record<string, CapabilityConfigValue | null> = {
          ...(draft.capabilities ?? {}),
        };
        if (mode === 'inherit') {
          delete nextCaps[capId];
        } else if (mode === 'disable') {
          nextCaps[capId] = false;
        } else {
          const existing = nextCaps[capId];
          if (existing === undefined || existing === false || existing === null) {
            nextCaps[capId] = defaultEnabledCapabilityValue(capId);
          }
        }
        const { capabilities: _removed, ...rest } = draft;
        return Object.keys(nextCaps).length > 0 ? { ...rest, capabilities: nextCaps } : rest;
      });
    },

    setDraftCapabilityConfig(capId: string, value: CapabilityConfigValue | null): void {
      mutateActiveDraft((draft) => ({
        ...draft,
        capabilities: {
          ...(draft.capabilities ?? {}),
          [capId]: value,
        },
      }));
    },

    resetActiveLayerDraft(): void {
      const prev = store.getSnapshot();
      const editor = prev.activeLayerEditor;
      if (editor === undefined) {
        return;
      }
      if (editor.isNew) {
        const freshDraft: PromptLayerDef = {
          id: editor.draft.id,
          version: '1.0.0',
          title: '',
          archetype: 'persona',
          playable: false,
        };
        recompute({
          activeLayerEditor: {
            isNew: true,
            draft: freshDraft,
            isDirty: true,
            hasCustomId: false,
          },
          gateRejection: undefined,
        });
        return;
      }
      const saved =
        editor.originalId !== undefined
          ? prev.catalog.find((l) => l.id === editor.originalId)
          : undefined;
      if (saved === undefined) {
        return;
      }
      recompute({
        activeLayerEditor: {
          isNew: false,
          originalId: saved.id,
          draft: structuredClone(saved),
          isDirty: false,
          hasCustomId: true,
        },
        gateRejection: undefined,
      });
    },

    applySavedLayer(savedLayer: PromptLayerDef): void {
      const prev = store.getSnapshot();
      const nextCatalog = [...prev.catalog.filter((item) => item.id !== savedLayer.id), savedLayer];
      const nextEditor: ActiveLayerEditorState = {
        isNew: false,
        originalId: savedLayer.id,
        draft: structuredClone(savedLayer),
        isDirty: false,
        hasCustomId: true,
      };
      recompute({
        catalog: nextCatalog,
        focus: { kind: 'layer', layerId: savedLayer.id, isNew: false },
        activeLayerEditor: nextEditor,
        gateRejection: undefined,
      });
    },

    loadRecipeForEditing(recipeId: LayerId): boolean {
      const prev = store.getSnapshot();
      const recipe = prev.catalog.find((layer) => layer.id === recipeId);
      if (recipe === undefined) {
        return false;
      }
      hasInitializedStack = true;
      const unpackedIncludes = (recipe.includes ?? []).filter((id) => id !== recipe.id);
      const unpackedDraft = extractDraftFromLayer(recipe);
      recompute({
        entryLayerIds: unpackedIncludes,
        draftTweak: unpackedDraft,
        editingRecipe: extractEditingMeta(recipe),
        focus: { kind: 'folded' },
        gateRejection: undefined,
      });
      return true;
    },

    detachEditingRecipe(): void {
      const prev = store.getSnapshot();
      if (prev.editingRecipe === undefined) {
        return;
      }
      recompute({
        editingRecipe: undefined,
        gateRejection: undefined,
      });
    },

    applySavedRecipe(savedLayer: PromptLayerDef): void {
      const prev = store.getSnapshot();
      const nextCatalog = [...prev.catalog.filter((item) => item.id !== savedLayer.id), savedLayer];
      const unpackedIncludes = (savedLayer.includes ?? []).filter((id) => id !== savedLayer.id);
      const unpackedDraft = extractDraftFromLayer(savedLayer);
      hasInitializedStack = true;
      recompute({
        catalog: nextCatalog,
        entryLayerIds: unpackedIncludes,
        draftTweak: unpackedDraft,
        editingRecipe: extractEditingMeta(savedLayer),
        focus: { kind: 'folded' },
        gateRejection: undefined,
      });
    },

    applySavedTweak(savedLayer: PromptLayerDef): void {
      const prev = store.getSnapshot();
      const nextCatalog = [...prev.catalog.filter((item) => item.id !== savedLayer.id), savedLayer];
      const nextStack = [...prev.entryLayerIds.filter((id) => id !== savedLayer.id), savedLayer.id];
      hasInitializedStack = true;
      recompute({
        catalog: nextCatalog,
        entryLayerIds: nextStack,
        draftTweak: EMPTY_DRAFT_TWEAK,
        gateRejection: undefined,
      });
    },

    removeCatalogLayer(layerId: LayerId): void {
      const prev = store.getSnapshot();
      const nextCatalog = prev.catalog.filter((item) => item.id !== layerId);
      const nextStack = prev.entryLayerIds.filter((id) => id !== layerId);
      const nextEditing = prev.editingRecipe?.id === layerId ? undefined : prev.editingRecipe;
      const nextEditor =
        prev.activeLayerEditor?.originalId === layerId ? undefined : prev.activeLayerEditor;
      const nextFocus: StudioFocusMode =
        prev.focus.kind === 'layer' && prev.focus.layerId === layerId
          ? { kind: 'folded' }
          : prev.focus;
      recompute({
        catalog: nextCatalog,
        entryLayerIds: nextStack,
        editingRecipe: nextEditing,
        activeLayerEditor: nextEditor,
        focus: nextFocus,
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
      const nextCaps: Record<string, CapabilityConfigValue | null> = {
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

    buildDraftTopLayer(): PromptLayerDef | undefined {
      const prev = store.getSnapshot();
      if (!prev.hasDraftChanges) {
        return undefined;
      }
      return materializeDraftLayer(prev.draftTweak, DRAFT_TWEAK_LAYER_ID, 'Canvas Draft');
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

    buildRecipeLayerDef(input: Readonly<SaveRecipeInput>): PromptLayerDef | undefined {
      const prev = store.getSnapshot();
      if (!prev.canSaveRecipe) {
        return undefined;
      }
      const cleanTitle = input.title.trim() || input.id;
      const cleanSummary = input.summary?.trim();
      const includes = prev.entryLayerIds.filter((id) => id !== input.id);
      const existing =
        prev.editingRecipe?.id === input.id
          ? prev.catalog.find((layer) => layer.id === input.id)
          : undefined;

      return {
        id: input.id,
        version: input.version ?? existing?.version ?? '1.0.0',
        title: cleanTitle,
        ...(cleanSummary !== undefined && cleanSummary.length > 0 ? { summary: cleanSummary } : {}),
        archetype: 'recipe',
        playable: existing?.playable ?? true,
        ...(includes.length > 0 ? { includes } : {}),
        ...(Object.keys(prev.draftTweak.sections).length > 0
          ? { sections: prev.draftTweak.sections }
          : {}),
        ...(Object.keys(prev.draftTweak.triggers).length > 0
          ? { triggers: prev.draftTweak.triggers }
          : {}),
        ...(Object.keys(prev.draftTweak.capabilities).length > 0
          ? { capabilities: prev.draftTweak.capabilities }
          : {}),
        ...(existing?.state !== undefined ? { state: existing.state } : {}),
      };
    },

    getPreviewRpcPayload(): VirtualismRpcRequest<'layers/previewStack'> {
      const prev = store.getSnapshot();
      if (prev.focus.kind === 'layer' && prev.activeLayerEditor !== undefined) {
        const editor = prev.activeLayerEditor;
        if (!editor.isNew && !editor.isDirty) {
          return { entryLayerIds: [editor.draft.id] };
        }
        const safeDraft: PromptLayerDef = {
          ...editor.draft,
          title: editor.draft.title.trim().length > 0 ? editor.draft.title : editor.draft.id,
        };
        return {
          entryLayerIds: [...(editor.draft.includes ?? [])],
          draftTopLayer: safeDraft,
        };
      }

      if (prev.editingRecipe !== undefined && !prev.isEditingRecipeDirty) {
        return { entryLayerIds: [prev.editingRecipe.id] };
      }

      const draftTopLayer = prev.hasDraftChanges
        ? materializeDraftLayer(prev.draftTweak, DRAFT_TWEAK_LAYER_ID, 'Canvas Draft')
        : undefined;

      return {
        entryLayerIds: [...prev.entryLayerIds],
        ...(draftTopLayer !== undefined ? { draftTopLayer } : {}),
      };
    },

    getLaunchRpcPayload(openingId?: string): VirtualismRpcRequest<'sessions/createFromLayers'> {
      const base = this.getPreviewRpcPayload();
      return {
        ...base,
        ...(openingId !== undefined && openingId.length > 0 ? { openingId } : {}),
      };
    },
  };
}
