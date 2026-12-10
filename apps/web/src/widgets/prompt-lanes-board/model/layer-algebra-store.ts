import {
  BUILTIN_CAPABILITY_IDS,
  type CapabilityConfigValue,
  DomainError,
  type FoldedLayerComposition,
  foldLayerStack,
  type JsonObject,
  type LayerId,
  type LayerKind,
  type LayerProvenanceEntry,
  type LayerSectionPatch,
  type LayerTriggerPatch,
  linearizeLayerIncludes,
  normalizeFolderPath,
  normalizeLayerTags,
  type PromptLayerDef,
  parseLayerId,
  type RemoteLayerInputLock,
  readOpeningsCapability,
  type SandboxMechanicScriptDef,
  type SandboxPermissionsDef,
  type SandboxUiSurfaceDef,
  type StateContractPatchDef,
  type StateFieldSchema,
  type VirtualismRpcRequest,
} from '@virtualism/shared';
import { createObservableStore, type ObservableSnapshot } from '../../../shared/store.ts';
import { type CapabilityTriState, defaultEnabledCapabilityValue } from './capability-editors.ts';
import { resolveLayerKind, tryNormalizeFolderPath } from './folder-tags.ts';
import {
  buildCollapsibleStackTree,
  type CrossLayerOverrideItem,
  computeLayerOccupancy,
  extractCrossLayerOverrides,
  type FourDotOccupancy,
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
  type SectionDiffEntry,
  type TreeDiffResult,
  type TriggerDiffEntry,
} from './tree-diff.ts';

export const TIER0_DYNAMIC_MACRO_REGEX = /\{\{\s*(time|date|random|dice|roll|state\b)[^}]*\}\}/i;

const MAX_SLUG_LENGTH = 64;
const MAX_PREFIX_LENGTH = 16;
const DEFAULT_UNTITLED_RPC_TITLE = 'Untitled Draft';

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

export type StudioStackFocus =
  | { readonly kind: 'self' }
  | { readonly kind: 'merged' }
  | { readonly kind: 'base'; readonly layerId: LayerId };

export interface ActiveLayerEditorState {
  readonly isNew: boolean;
  readonly originalId?: LayerId;
  readonly draft: PromptLayerDef;
  readonly isDirty: boolean;
  readonly hasCustomId: boolean;
}

export interface DraftLayerMetaPatch {
  readonly id?: LayerId;
  readonly title?: string;
  readonly version?: string;
  readonly summary?: string;
  readonly kind?: LayerKind;
  readonly folder?: string;
  readonly tags?: readonly string[];
  readonly markCustomId?: boolean;
}

export interface LayerAlgebraWorkbenchState {
  readonly catalog: readonly PromptLayerDef[];
  /** Always owns ONE active work: `draft` IS `★ 本层`, `draft.includes ?? []` IS the base stack. */
  readonly activeWork: ActiveLayerEditorState;
  readonly focus: StudioStackFocus;
  readonly activePrimitiveTab: StudioPrimitiveKey;

  /** Explicit base layer IDs (`activeWork.draft.includes ?? []`) in bottom-to-top override order. */
  readonly baseEntryIds: readonly LayerId[];
  readonly linearizedBaseLayers: readonly PromptLayerDef[];
  readonly inheritedFolded: FoldedLayerComposition;
  readonly stackTree: readonly StackTreeNode[];
  readonly selfOccupancy: FourDotOccupancy;

  /** Full ordered layers `[...linearizedBaseLayers, effectiveDraftForFold]`. */
  readonly effectiveLayers: readonly PromptLayerDef[];
  /** Complete merged composition of all base layers + `★ 本层`. */
  readonly folded: FoldedLayerComposition;
  /** Total layers in the active work: `1 + linearizedBaseLayers.length` (always >= 1). */
  readonly totalLayerCount: number;

  // Diffs for `★ 本层` (`focus.kind === 'self'`) comparing `linearizedBaseLayers` vs `activeWork.draft`
  readonly selfStateTreeDiff: TreeDiffResult;
  readonly selfCapabilityDiffs: readonly CapabilityDiffEntry[];
  readonly selfSectionDiffs: Readonly<Record<string, SectionDiffEntry>>;
  readonly selfTriggerDiffs: Readonly<Record<string, TriggerDiffEntry>>;

  // Diffs & Overrides for `合并总览` (`focus.kind === 'merged'`) across `[...linearizedBaseLayers, effectiveDraftForFold]`
  readonly crossLayerOverrides: readonly CrossLayerOverrideItem[];
  readonly mergedStateTreeDiff: TreeDiffResult;
  readonly mergedCapabilityDiffs: readonly CapabilityDiffEntry[];
  readonly mergedSectionDiffs: Readonly<Record<string, SectionDiffEntry>>;
  readonly mergedTriggerDiffs: Readonly<Record<string, TriggerDiffEntry>>;
  readonly removedSections: readonly LayerProvenanceEntry[];
  readonly removedTriggers: readonly LayerProvenanceEntry[];

  readonly estimatedPrefixTokens: number;
  readonly hostCompiledTier0?: string;
  readonly foldError?: LayerFoldError;
  readonly gateRejection?: Tier0GateViolation;
  readonly revision: number;
}

export interface LayerAlgebraWorkbenchStore extends ObservableSnapshot<LayerAlgebraWorkbenchState> {
  loadCatalog(layers: readonly PromptLayerDef[], initialBaseStack?: readonly LayerId[]): void;

  // Document Lifecycle & Navigation Intents
  startCreateNewLayer(options?: Readonly<{ readonly folder?: string }>): void;
  openLayerForEditing(layerId: LayerId, tab?: StudioPrimitiveKey): boolean;
  openWorkWithBaseStack(layerIds: readonly LayerId[]): void;
  pushToWorkBaseStack(layerId: LayerId): boolean;
  resetActiveWorkDraft(): void;
  applySavedWork(savedLayer: PromptLayerDef): void;
  removeCatalogLayer(layerId: LayerId): void;

  // Studio Stack Focus & Primitive Tabs
  selectSelfLayer(tab?: StudioPrimitiveKey): void;
  selectMergedOverview(tab?: StudioPrimitiveKey): void;
  selectBaseLayer(layerId: LayerId, tab?: StudioPrimitiveKey): void;
  setActivePrimitiveTab(tab: StudioPrimitiveKey): void;

  // Underneath Base Stack Manipulation (`activeWork.draft.includes`)
  addBaseLayer(depId: LayerId): boolean;
  removeBaseLayer(depId: LayerId): void;
  moveBaseLayer(depId: LayerId, direction: 'up' | 'down'): void;
  reorderBaseLayer(sourceId: LayerId, targetEntryIndex: number): void;
  clearBaseLayers(): void;

  // Direct Editing on `★ 本层` (`activeWork.draft`) & Write-Through from `合并总览`
  updateDraftMeta(patch: Readonly<DraftLayerMetaPatch>): void;
  upsertDraftSection(sectionId: string, patch: Readonly<LayerSectionPatch>): boolean;
  maskDraftSection(sectionId: string): void;
  removeDraftSectionKey(sectionId: string): void;
  suppressSection(sectionId: string): void;
  restoreSection(sectionId: string): void;
  upsertDraftTrigger(triggerId: string, patch: Readonly<LayerTriggerPatch>): void;
  maskDraftTrigger(triggerId: string): void;
  removeDraftTriggerKey(triggerId: string): void;
  suppressTrigger(triggerId: string): void;
  restoreTrigger(triggerId: string): void;
  upsertDraftStateField(fieldKey: string, schema: StateFieldSchema | null): void;
  removeDraftStateFieldKey(fieldKey: string): void;
  setDraftInitialStateMerge(initialStateMerge: JsonObject | undefined): void;
  setDraftCapabilityMode(capId: string, mode: CapabilityTriState): void;
  setDraftCapabilityConfig(capId: string, value: CapabilityConfigValue | null): void;
  toggleCapability(capabilityId: string, enabled: boolean): void;
  promoteToRecipeAndEnableOpenings(): void;

  // Tier-1 Sandbox Authoring (`scripts`, `tables`, `sandboxUi`, `permissions`, `remoteInputs`)
  upsertDraftScript(scriptId: string, script: Readonly<SandboxMechanicScriptDef>): void;
  maskDraftScript(scriptId: string): void;
  removeDraftScriptKey(scriptId: string): void;
  upsertDraftTable(tableKey: string, data: JsonObject): void;
  maskDraftTable(tableKey: string): void;
  removeDraftTableKey(tableKey: string): void;
  setDraftSandboxUi(surface: SandboxUiSurfaceDef | null | undefined): void;
  setDraftPermissions(permissions: SandboxPermissionsDef | null | undefined): void;
  setDraftRemoteInput(layerId: LayerId, lock: RemoteLayerInputLock | undefined): void;

  // Host Preview, Gates & RPC Payloads
  clearGateRejection(): void;
  applyHostPreview(estimatedPrefixTokens: number, compiledTier0: string): void;
  getPreviewRpcPayload(): VirtualismRpcRequest<'layers/previewStack'>;
  getLaunchRpcPayload(openingId?: string): VirtualismRpcRequest<'sessions/createFromLayers'>;
}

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

/**
 * Returns true iff `draft` defines any own primitive patches (sections, triggers,
 * state fields, initial state merge, or capabilities) beyond `includes` and metadata.
 */
export function hasOwnLayerPatches(draft: Readonly<PromptLayerDef>): boolean {
  if (draft.sections !== undefined && Object.keys(draft.sections).length > 0) {
    return true;
  }
  if (draft.triggers !== undefined && Object.keys(draft.triggers).length > 0) {
    return true;
  }
  if (draft.state?.fieldsPatch !== undefined && Object.keys(draft.state.fieldsPatch).length > 0) {
    return true;
  }
  if (
    draft.state?.initialStateMerge !== undefined &&
    Object.keys(draft.state.initialStateMerge).length > 0
  ) {
    return true;
  }
  if (draft.capabilities !== undefined && Object.keys(draft.capabilities).length > 0) {
    return true;
  }
  if (draft.tables !== undefined && Object.keys(draft.tables).length > 0) {
    return true;
  }
  if (draft.scripts !== undefined && Object.keys(draft.scripts).length > 0) {
    return true;
  }
  if (draft.sandboxUi !== undefined) {
    return true;
  }
  if (draft.permissions !== undefined) {
    return true;
  }
  if (draft.remoteInputs !== undefined && Object.keys(draft.remoteInputs).length > 0) {
    return true;
  }
  return false;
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

function normalizePromptLayer(layer: Readonly<PromptLayerDef>): PromptLayerDef {
  const cleanSummary = layer.summary?.trim();
  const resolvedKind = resolveLayerKind(layer);
  const normalizedFolder = tryNormalizeFolderPath(layer.folder);
  const normalizedTags = normalizeLayerTags(layer.tags);
  const dedupedIncludes: LayerId[] = [];
  if (layer.includes !== undefined) {
    for (const depId of layer.includes) {
      if (depId !== layer.id && !dedupedIncludes.includes(depId)) {
        dedupedIncludes.push(depId);
      }
    }
  }
  const hasIncludes = dedupedIncludes.length > 0;
  const hasRemoteInputs =
    layer.remoteInputs !== undefined && Object.keys(layer.remoteInputs).length > 0;
  const hasSections = layer.sections !== undefined && Object.keys(layer.sections).length > 0;
  const hasTriggers = layer.triggers !== undefined && Object.keys(layer.triggers).length > 0;
  const hasCapabilities =
    layer.capabilities !== undefined && Object.keys(layer.capabilities).length > 0;
  const hasTables = layer.tables !== undefined && Object.keys(layer.tables).length > 0;
  const hasScripts = layer.scripts !== undefined && Object.keys(layer.scripts).length > 0;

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
    kind: resolvedKind,
    ...(normalizedFolder !== undefined ? { folder: normalizedFolder } : {}),
    ...(normalizedTags !== undefined ? { tags: normalizedTags } : {}),
    ...(hasIncludes ? { includes: dedupedIncludes } : {}),
    ...(hasRemoteInputs && layer.remoteInputs !== undefined
      ? { remoteInputs: layer.remoteInputs }
      : {}),
    ...(hasSections && layer.sections !== undefined ? { sections: layer.sections } : {}),
    ...(hasTriggers && layer.triggers !== undefined ? { triggers: layer.triggers } : {}),
    ...(normalizedState !== undefined ? { state: normalizedState } : {}),
    ...(hasCapabilities && layer.capabilities !== undefined
      ? { capabilities: layer.capabilities }
      : {}),
    ...(hasTables && layer.tables !== undefined ? { tables: layer.tables } : {}),
    ...(hasScripts && layer.scripts !== undefined ? { scripts: layer.scripts } : {}),
    ...(layer.sandboxUi !== undefined ? { sandboxUi: layer.sandboxUi } : {}),
    ...(layer.permissions !== undefined ? { permissions: layer.permissions } : {}),
  };
}

function createBlankWork(
  existingIds: Iterable<string>,
  options?: Readonly<{
    readonly includes?: readonly LayerId[];
    readonly kind?: LayerKind;
    readonly folder?: string;
  }>,
): ActiveLayerEditorState {
  const includes = options?.includes !== undefined ? [...options.includes] : [];
  const hasBases = includes.length > 0;
  const kind: LayerKind = options?.kind ?? (hasBases ? 'vrecipe' : 'vlayer');
  const normalizedFolder = tryNormalizeFolderPath(options?.folder);
  const id = deriveLayerSlugId('', kind === 'vrecipe' ? 'recipe' : 'layer', existingIds);

  const draft: PromptLayerDef = normalizePromptLayer({
    id,
    version: '1.0.0',
    title: '',
    kind,
    ...(normalizedFolder !== undefined ? { folder: normalizedFolder } : {}),
    ...(hasBases ? { includes } : {}),
  });

  return {
    isNew: true,
    draft,
    isDirty: hasBases,
    hasCustomId: false,
  };
}

function isNewWorkDirty(work: Readonly<ActiveLayerEditorState>): boolean {
  const { draft } = work;
  return (
    work.hasCustomId ||
    draft.title.trim().length > 0 ||
    (draft.summary?.trim().length ?? 0) > 0 ||
    draft.folder !== undefined ||
    (draft.tags?.length ?? 0) > 0 ||
    (draft.includes?.length ?? 0) > 0 ||
    hasOwnLayerPatches(draft) ||
    resolveLayerKind(draft) === 'vrecipe' ||
    draft.version !== '1.0.0'
  );
}

function dedupeValidLayerIds(
  candidateIds: readonly LayerId[],
  catalogMap: ReadonlyMap<LayerId, PromptLayerDef>,
  excludeId?: LayerId,
): readonly LayerId[] {
  const seen = new Set<LayerId>();
  const result: LayerId[] = [];
  for (const id of candidateIds) {
    if (id === excludeId) {
      continue;
    }
    if (catalogMap.has(id) && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

function computeWorkbenchSnapshot(
  catalog: readonly PromptLayerDef[],
  rawActiveWork: ActiveLayerEditorState,
  focus: StudioStackFocus,
  activePrimitiveTab: StudioPrimitiveKey,
  revision: number,
  gateRejection?: Tier0GateViolation,
): LayerAlgebraWorkbenchState {
  const catalogMap = new Map<LayerId, PromptLayerDef>();
  for (const layer of catalog) {
    catalogMap.set(layer.id, layer);
  }

  let resolvedWork: ActiveLayerEditorState = rawActiveWork;
  if (!resolvedWork.isNew) {
    const saved =
      resolvedWork.originalId !== undefined ? catalogMap.get(resolvedWork.originalId) : undefined;
    if (saved !== undefined) {
      const dirty = !isCanonicalEqual(
        normalizePromptLayer(resolvedWork.draft),
        normalizePromptLayer(saved),
      );
      resolvedWork = {
        ...resolvedWork,
        isDirty: dirty,
      };
    } else {
      // Saved backing layer disappeared from catalog -> detach cleanly as unsaved draft
      resolvedWork = {
        isNew: true,
        draft: resolvedWork.draft,
        isDirty: true,
        hasCustomId: resolvedWork.hasCustomId,
      };
    }
  } else {
    resolvedWork = {
      ...resolvedWork,
      isDirty: isNewWorkDirty(resolvedWork),
    };
  }

  const rawIncludes = resolvedWork.draft.includes ?? [];
  const baseEntryIds: readonly LayerId[] =
    catalogMap.size > 0
      ? dedupeValidLayerIds(rawIncludes, catalogMap, resolvedWork.draft.id)
      : rawIncludes.filter((id) => id !== resolvedWork.draft.id);

  let linearizedBaseLayers: readonly PromptLayerDef[] = [];
  let foldError: LayerFoldError | undefined;

  if (baseEntryIds.length > 0) {
    try {
      linearizedBaseLayers = linearizeLayerIncludes(baseEntryIds, (id) => catalogMap.get(id));
    } catch (cause) {
      if (cause instanceof DomainError) {
        foldError = { code: cause.code, message: cause.message };
      } else {
        foldError = {
          code: 'LAYER_FOLD_ERROR',
          message: cause instanceof Error ? cause.message : String(cause),
        };
      }
      linearizedBaseLayers = baseEntryIds
        .map((id) => catalogMap.get(id))
        .filter((item): item is PromptLayerDef => item !== undefined);
    }
  }

  const inheritedFolded =
    linearizedBaseLayers.length > 0 ? foldLayerStack(linearizedBaseLayers) : EMPTY_FOLDED;

  const effectiveDraftForFold: PromptLayerDef = {
    ...resolvedWork.draft,
    title:
      resolvedWork.draft.title.trim().length > 0
        ? resolvedWork.draft.title.trim()
        : resolvedWork.draft.id,
  };

  const effectiveLayers: readonly PromptLayerDef[] = [
    ...linearizedBaseLayers,
    effectiveDraftForFold,
  ];
  const folded = foldLayerStack(effectiveLayers);
  const totalLayerCount = 1 + linearizedBaseLayers.length;

  const stackTree = buildCollapsibleStackTree(baseEntryIds, catalogMap, linearizedBaseLayers);
  const selfOccupancy = computeLayerOccupancy(resolvedWork.draft);

  // Self vs. Inherited diffs (`focus.kind === 'self'`)
  const selfStateTreeDiff = computeSingleLayerStateTreeDiff(
    linearizedBaseLayers,
    effectiveDraftForFold,
    folded.stateContract,
  );
  const selfCapabilityDiffs = computeSingleLayerCapabilityDiffs(
    linearizedBaseLayers,
    effectiveDraftForFold,
  );
  const selfSectionDiffs = computeSingleLayerSectionDiffs(
    linearizedBaseLayers,
    effectiveDraftForFold,
  );
  const selfTriggerDiffs = computeSingleLayerTriggerDiffs(
    linearizedBaseLayers,
    effectiveDraftForFold,
  );

  // Full-stack diffs & cross-layer overrides (`focus.kind === 'merged'`)
  const mergedStateTreeDiff = computeStateTreeDiff(effectiveLayers, folded.stateContract);
  const mergedCapabilityDiffs = computeCapabilityDiffs(effectiveLayers);
  const mergedSectionDiffs = computeSectionDiffs(effectiveLayers);
  const mergedTriggerDiffs = computeTriggerDiffs(effectiveLayers);

  const crossLayerOverrides = extractCrossLayerOverrides(folded, effectiveLayers, {
    selfLayerId: resolvedWork.draft.id,
    stateTreeDiff: mergedStateTreeDiff,
    capabilityDiffs: mergedCapabilityDiffs,
    triggerDiffs: mergedTriggerDiffs,
  });

  const removedSections = Object.values(folded.provenance.sections).filter(
    (entry) => !entry.active,
  );
  const removedTriggers = Object.values(folded.provenance.triggers).filter(
    (entry) => !entry.active,
  );

  // Auto-fallback `{ kind: 'base' }` to `{ kind: 'self' }` if layer is no longer in base stack or catalog
  let resolvedFocus: StudioStackFocus = focus;
  if (resolvedFocus.kind === 'base') {
    const baseId = resolvedFocus.layerId;
    const stillValid =
      catalogMap.has(baseId) && linearizedBaseLayers.some((layer) => layer.id === baseId);
    if (!stillValid) {
      resolvedFocus = { kind: 'self' };
    }
  }

  return {
    catalog,
    activeWork: resolvedWork,
    focus: resolvedFocus,
    activePrimitiveTab,
    baseEntryIds,
    linearizedBaseLayers,
    inheritedFolded,
    stackTree,
    selfOccupancy,
    effectiveLayers,
    folded,
    totalLayerCount,
    selfStateTreeDiff,
    selfCapabilityDiffs,
    selfSectionDiffs,
    selfTriggerDiffs,
    crossLayerOverrides,
    mergedStateTreeDiff,
    mergedCapabilityDiffs,
    mergedSectionDiffs,
    mergedTriggerDiffs,
    removedSections,
    removedTriggers,
    estimatedPrefixTokens: estimateFoldedPrefixTokens(folded),
    ...(foldError !== undefined ? { foldError } : {}),
    ...(gateRejection !== undefined ? { gateRejection } : {}),
    revision,
  };
}

function computePreviewRpcPayload(
  activeWork: Readonly<ActiveLayerEditorState>,
  baseEntryIds: readonly LayerId[],
): VirtualismRpcRequest<'layers/previewStack'> {
  const baseIds = [...baseEntryIds];

  // Case 1: Clean saved catalog layer -> launch directly by saved ID
  if (!activeWork.isNew && !activeWork.isDirty) {
    return { entryLayerIds: [activeWork.draft.id] };
  }

  // Case 2: Unsaved work with no own patches -> pure 0-layer chat (`[]`) or pure base stack (`['a', 'b']`)
  if (activeWork.isNew && !hasOwnLayerPatches(activeWork.draft)) {
    return { entryLayerIds: baseIds };
  }

  // Case 3: Unsaved or dirty own patches in `★ 本层` -> linearize base stack + append stripped `draftTopLayer`
  const { includes: _strippedIncludes, ...draftWithoutIncludes } = activeWork.draft;
  const safeTitle = activeWork.draft.title.trim() || DEFAULT_UNTITLED_RPC_TITLE;
  const draftTopLayer: PromptLayerDef = {
    ...draftWithoutIncludes,
    title: safeTitle,
  };
  return {
    entryLayerIds: baseIds,
    draftTopLayer,
  };
}

/**
 * React-free Unified Single-Work Canvas store powering `PromptLanesBoardWidget`.
 * At all times the Studio owns ONE Active Work (`activeWork.draft` = pinned top `★ Self Layer`,
 * `activeWork.draft.includes` = optional underneath Base Stack). Every edit in either `★ 本层`
 * or `合并总览` writes directly to `activeWork.draft`, eliminating split-brain draft overlays.
 */
export function createLayerAlgebraStore(): LayerAlgebraWorkbenchStore {
  const initialWork = createBlankWork([]);
  const initialSnapshot = computeWorkbenchSnapshot(
    [],
    initialWork,
    { kind: 'self' },
    'sections',
    0,
  );

  const store = createObservableStore<LayerAlgebraWorkbenchState>(initialSnapshot);

  const recompute = (
    next: Readonly<{
      catalog?: readonly PromptLayerDef[];
      activeWork?: ActiveLayerEditorState;
      focus?: StudioStackFocus;
      activePrimitiveTab?: StudioPrimitiveKey;
      gateRejection?: Tier0GateViolation | undefined;
    }>,
  ): void => {
    const prev = store.getSnapshot();
    const prevPreviewSig = JSON.stringify(
      computePreviewRpcPayload(prev.activeWork, prev.baseEntryIds),
    );
    const catalog = next.catalog ?? prev.catalog;
    const activeWork = next.activeWork ?? prev.activeWork;
    const focus = next.focus ?? prev.focus;
    const activePrimitiveTab = next.activePrimitiveTab ?? prev.activePrimitiveTab;
    const gateRejection = Object.hasOwn(next, 'gateRejection') ? next.gateRejection : undefined;

    const computed = computeWorkbenchSnapshot(
      catalog,
      activeWork,
      focus,
      activePrimitiveTab,
      prev.revision + 1,
      gateRejection,
    );
    const nextPreviewSig = JSON.stringify(
      computePreviewRpcPayload(computed.activeWork, computed.baseEntryIds),
    );

    if (prevPreviewSig === nextPreviewSig && prev.hostCompiledTier0 !== undefined) {
      store.set({
        ...computed,
        estimatedPrefixTokens: prev.estimatedPrefixTokens,
        hostCompiledTier0: prev.hostCompiledTier0,
      });
      return;
    }

    store.set(computed);
  };

  const mutateActiveDraft = (
    updater: (draft: PromptLayerDef) => PromptLayerDef,
    extra?: Readonly<{ hasCustomId?: boolean; focus?: StudioStackFocus }>,
  ): void => {
    const prev = store.getSnapshot();
    const nextDraft = normalizePromptLayer(updater(prev.activeWork.draft));
    const nextWork: ActiveLayerEditorState = {
      ...prev.activeWork,
      draft: nextDraft,
      isDirty: true,
      ...(extra?.hasCustomId !== undefined ? { hasCustomId: extra.hasCustomId } : {}),
    };
    recompute({
      activeWork: nextWork,
      ...(extra?.focus !== undefined ? { focus: extra.focus } : {}),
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

    loadCatalog(layers: readonly PromptLayerDef[], initialBaseStack?: readonly LayerId[]): void {
      const prev = store.getSnapshot();
      const nextCatalog = [...layers];
      const existingIds = nextCatalog.map((layer) => layer.id);
      const catalogMap = new Map<LayerId, PromptLayerDef>();
      for (const layer of nextCatalog) {
        catalogMap.set(layer.id, layer);
      }

      if (initialBaseStack !== undefined) {
        const validIds = dedupeValidLayerIds(initialBaseStack, catalogMap);
        const compositeWork = createBlankWork(existingIds, {
          includes: validIds,
          kind: validIds.length > 0 ? 'vrecipe' : 'vlayer',
        });
        recompute({
          catalog: nextCatalog,
          activeWork: compositeWork,
          focus: validIds.length > 0 ? { kind: 'merged' } : { kind: 'self' },
          gateRejection: undefined,
        });
        return;
      }

      let nextWork = prev.activeWork;
      if (nextWork.isNew && !nextWork.hasCustomId && catalogMap.has(nextWork.draft.id)) {
        const prefix = (nextWork.draft.includes?.length ?? 0) > 0 ? 'recipe' : 'layer';
        const nonCollidingId = deriveLayerSlugId(nextWork.draft.title, prefix, existingIds);
        nextWork = {
          ...nextWork,
          draft: { ...nextWork.draft, id: nonCollidingId },
        };
      }

      recompute({
        catalog: nextCatalog,
        activeWork: nextWork,
        gateRejection: undefined,
      });
    },

    startCreateNewLayer(options?: Readonly<{ readonly folder?: string }>): void {
      const prev = store.getSnapshot();
      const blankWork = createBlankWork(
        prev.catalog.map((l) => l.id),
        options?.folder !== undefined ? { folder: options.folder } : undefined,
      );
      recompute({
        activeWork: blankWork,
        focus: { kind: 'self' },
        activePrimitiveTab: 'sections',
        gateRejection: undefined,
      });
    },

    openLayerForEditing(layerId: LayerId, tab?: StudioPrimitiveKey): boolean {
      const prev = store.getSnapshot();
      const target = prev.catalog.find((layer) => layer.id === layerId);
      if (target === undefined) {
        return false;
      }
      const cleanedDraft = normalizePromptLayer(structuredClone(target));
      const nextWork: ActiveLayerEditorState = {
        isNew: false,
        originalId: target.id,
        draft: cleanedDraft,
        isDirty: false,
        hasCustomId: true,
      };
      recompute({
        activeWork: nextWork,
        focus: { kind: 'self' },
        ...(tab !== undefined ? { activePrimitiveTab: tab } : {}),
        gateRejection: undefined,
      });
      return true;
    },

    openWorkWithBaseStack(layerIds: readonly LayerId[]): void {
      const prev = store.getSnapshot();
      const catalogMap = new Map<LayerId, PromptLayerDef>();
      for (const layer of prev.catalog) {
        catalogMap.set(layer.id, layer);
      }
      const validIds = dedupeValidLayerIds(layerIds, catalogMap);
      const nextWork = createBlankWork(
        prev.catalog.map((l) => l.id),
        {
          includes: validIds,
          kind: validIds.length > 0 ? 'vrecipe' : 'vlayer',
        },
      );
      recompute({
        activeWork: nextWork,
        focus: validIds.length > 0 ? { kind: 'merged' } : { kind: 'self' },
        gateRejection: undefined,
      });
    },

    pushToWorkBaseStack(layerId: LayerId): boolean {
      const prev = store.getSnapshot();
      const catalogMap = new Map<LayerId, PromptLayerDef>();
      for (const layer of prev.catalog) {
        catalogMap.set(layer.id, layer);
      }
      if (!catalogMap.has(layerId)) {
        return false;
      }

      if (prev.activeWork.isNew) {
        const currentIncludes = prev.activeWork.draft.includes ?? [];
        const alreadyIn = currentIncludes.includes(layerId);
        if (!alreadyIn) {
          if (
            layerId === prev.activeWork.draft.id ||
            wouldCreateIncludeCycle(
              prev.activeWork.draft.id,
              layerId,
              catalogMap,
              prev.activeWork.draft.includes,
            )
          ) {
            return false;
          }
        }
        const nextIncludes = alreadyIn ? currentIncludes : [...currentIncludes, layerId];
        const shouldPromoteToRecipe =
          nextIncludes.length > 0 && prev.activeWork.draft.title.trim().length === 0;

        mutateActiveDraft(
          (draft) => ({
            ...draft,
            ...(shouldPromoteToRecipe ? { kind: 'vrecipe' } : {}),
            includes: nextIncludes,
          }),
          { focus: { kind: 'merged' } },
        );
        return true;
      }

      // When editing a saved catalog layer, never mutate it behind the user's back:
      // fork into a fresh unsaved composite draft with `[activeWork.draft.id, layerId]` as base stack.
      const deduped = dedupeValidLayerIds([prev.activeWork.draft.id, layerId], catalogMap);
      const nextWork = createBlankWork(
        prev.catalog.map((l) => l.id),
        {
          includes: deduped,
          kind: 'vrecipe',
        },
      );
      recompute({
        activeWork: nextWork,
        focus: { kind: 'merged' },
        gateRejection: undefined,
      });
      return true;
    },

    resetActiveWorkDraft(): void {
      const prev = store.getSnapshot();
      if (prev.activeWork.isNew) {
        const blank = createBlankWork(prev.catalog.map((l) => l.id));
        recompute({
          activeWork: blank,
          focus: { kind: 'self' },
          gateRejection: undefined,
        });
        return;
      }
      const saved =
        prev.activeWork.originalId !== undefined
          ? prev.catalog.find((layer) => layer.id === prev.activeWork.originalId)
          : undefined;
      if (saved === undefined) {
        return;
      }
      recompute({
        activeWork: {
          isNew: false,
          originalId: saved.id,
          draft: normalizePromptLayer(structuredClone(saved)),
          isDirty: false,
          hasCustomId: true,
        },
        gateRejection: undefined,
      });
    },

    applySavedWork(savedLayer: PromptLayerDef): void {
      const prev = store.getSnapshot();
      const cleanedSaved = normalizePromptLayer(structuredClone(savedLayer));
      const nextCatalog = [
        ...prev.catalog.filter((item) => item.id !== cleanedSaved.id),
        cleanedSaved,
      ];
      const nextWork: ActiveLayerEditorState = {
        isNew: false,
        originalId: cleanedSaved.id,
        draft: structuredClone(cleanedSaved),
        isDirty: false,
        hasCustomId: true,
      };
      recompute({
        catalog: nextCatalog,
        activeWork: nextWork,
        gateRejection: undefined,
      });
    },

    removeCatalogLayer(layerId: LayerId): void {
      const prev = store.getSnapshot();
      const nextCatalog = prev.catalog.filter((item) => item.id !== layerId);

      if (!prev.activeWork.isNew && prev.activeWork.originalId === layerId) {
        const blank = createBlankWork(nextCatalog.map((l) => l.id));
        recompute({
          catalog: nextCatalog,
          activeWork: blank,
          focus: { kind: 'self' },
          gateRejection: undefined,
        });
        return;
      }

      const currentIncludes = prev.activeWork.draft.includes ?? [];
      let nextWork = prev.activeWork;
      if (currentIncludes.includes(layerId)) {
        const filtered = currentIncludes.filter((id) => id !== layerId);
        const { includes: _removed, ...restDraft } = prev.activeWork.draft;
        nextWork = {
          ...prev.activeWork,
          draft: normalizePromptLayer(
            filtered.length > 0 ? { ...restDraft, includes: filtered } : restDraft,
          ),
        };
      }

      recompute({
        catalog: nextCatalog,
        activeWork: nextWork,
        gateRejection: undefined,
      });
    },

    selectSelfLayer(tab?: StudioPrimitiveKey): void {
      recompute({
        focus: { kind: 'self' },
        ...(tab !== undefined ? { activePrimitiveTab: tab } : {}),
        gateRejection: undefined,
      });
    },

    selectMergedOverview(tab?: StudioPrimitiveKey): void {
      recompute({
        focus: { kind: 'merged' },
        ...(tab !== undefined ? { activePrimitiveTab: tab } : {}),
        gateRejection: undefined,
      });
    },

    selectBaseLayer(layerId: LayerId, tab?: StudioPrimitiveKey): void {
      const prev = store.getSnapshot();
      const existsInBase =
        prev.catalog.some((layer) => layer.id === layerId) &&
        prev.linearizedBaseLayers.some((layer) => layer.id === layerId);
      if (!existsInBase) {
        return;
      }
      recompute({
        focus: { kind: 'base', layerId },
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

    addBaseLayer(depId: LayerId): boolean {
      const prev = store.getSnapshot();
      const draft = prev.activeWork.draft;
      if (depId === draft.id) {
        return false;
      }
      const catalogMap = new Map<LayerId, PromptLayerDef>();
      for (const layer of prev.catalog) {
        catalogMap.set(layer.id, layer);
      }
      if (!catalogMap.has(depId)) {
        return false;
      }
      if ((draft.includes ?? []).includes(depId)) {
        return false;
      }
      if (wouldCreateIncludeCycle(draft.id, depId, catalogMap, draft.includes)) {
        return false;
      }
      mutateActiveDraft((current) => ({
        ...current,
        includes: [...(current.includes ?? []), depId],
      }));
      return true;
    },

    removeBaseLayer(depId: LayerId): void {
      const prev = store.getSnapshot();
      if (!(prev.activeWork.draft.includes ?? []).includes(depId)) {
        return;
      }
      mutateActiveDraft((draft) => {
        const nextIncludes = (draft.includes ?? []).filter((id) => id !== depId);
        const { includes: _removed, ...rest } = draft;
        return nextIncludes.length > 0 ? { ...rest, includes: nextIncludes } : rest;
      });
    },

    moveBaseLayer(depId: LayerId, direction: 'up' | 'down'): void {
      const prev = store.getSnapshot();
      const current = [...(prev.activeWork.draft.includes ?? [])];
      const idx = current.indexOf(depId);
      if (idx === -1) {
        return;
      }
      // Higher index in `includes` = higher override priority (closer to `★ 本层`)
      const targetIdx = direction === 'up' ? idx + 1 : idx - 1;
      if (targetIdx < 0 || targetIdx >= current.length) {
        return;
      }
      const a = current[idx];
      const b = current[targetIdx];
      if (a === undefined || b === undefined) {
        return;
      }
      current[idx] = b;
      current[targetIdx] = a;
      mutateActiveDraft((draft) => ({ ...draft, includes: current }));
    },

    reorderBaseLayer(sourceId: LayerId, targetEntryIndex: number): void {
      const prev = store.getSnapshot();
      const current = [...(prev.activeWork.draft.includes ?? [])];
      const sourceIndex = current.indexOf(sourceId);
      if (sourceIndex === -1 || current.length <= 1) {
        return;
      }
      const clampedTarget = Math.max(0, Math.min(current.length - 1, Math.trunc(targetEntryIndex)));
      if (clampedTarget === sourceIndex) {
        return;
      }
      const [moved] = current.splice(sourceIndex, 1);
      if (moved === undefined) {
        return;
      }
      current.splice(clampedTarget, 0, moved);
      mutateActiveDraft((draft) => ({ ...draft, includes: current }));
    },

    clearBaseLayers(): void {
      const prev = store.getSnapshot();
      if ((prev.activeWork.draft.includes?.length ?? 0) === 0) {
        return;
      }
      mutateActiveDraft((draft) => {
        const { includes: _removed, ...rest } = draft;
        return rest;
      });
    },

    updateDraftMeta(patch: Readonly<DraftLayerMetaPatch>): void {
      const prev = store.getSnapshot();
      const work = prev.activeWork;

      const nextKind: LayerKind = patch.kind ?? resolveLayerKind(work.draft);
      const nextTitle = patch.title ?? work.draft.title;
      let nextId = patch.id ?? work.draft.id;
      let nextHasCustomId = patch.markCustomId ? true : work.hasCustomId;

      if (work.isNew && patch.id !== undefined) {
        nextHasCustomId = true;
      } else if (
        work.isNew &&
        !nextHasCustomId &&
        (patch.title !== undefined || patch.kind !== undefined) &&
        nextTitle.trim().length > 0
      ) {
        const prefix = nextKind === 'vrecipe' ? 'recipe' : 'layer';
        nextId = deriveLayerSlugId(
          nextTitle,
          prefix,
          prev.catalog.map((l) => l.id),
        );
      }

      const nextSummary = Object.hasOwn(patch, 'summary') ? patch.summary : work.draft.summary;
      let nextFolder = work.draft.folder;
      if (Object.hasOwn(patch, 'folder')) {
        if (patch.folder === undefined || patch.folder.trim().length === 0) {
          nextFolder = undefined;
        } else {
          try {
            nextFolder = normalizeFolderPath(patch.folder);
          } catch {
            // Keep previous valid folder if caller passes an incomplete/invalid path
          }
        }
      }
      const nextTags = Object.hasOwn(patch, 'tags')
        ? normalizeLayerTags(patch.tags)
        : work.draft.tags;

      mutateActiveDraft(
        (draft) => {
          const { folder: _prevFolder, tags: _prevTags, summary: _prevSummary, ...rest } = draft;
          return {
            ...rest,
            id: work.isNew ? nextId : draft.id,
            title: nextTitle,
            version: patch.version ?? draft.version,
            kind: nextKind,
            ...(nextSummary !== undefined ? { summary: nextSummary } : {}),
            ...(nextFolder !== undefined ? { folder: nextFolder } : {}),
            ...(nextTags !== undefined ? { tags: nextTags } : {}),
          };
        },
        { hasCustomId: nextHasCustomId },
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

    suppressSection(sectionId: string): void {
      const prev = store.getSnapshot();
      const existsInInherited = prev.inheritedFolded.sections.some((sec) => sec.id === sectionId);
      if (existsInInherited) {
        this.maskDraftSection(sectionId);
      } else {
        this.removeDraftSectionKey(sectionId);
      }
    },

    restoreSection(sectionId: string): void {
      this.removeDraftSectionKey(sectionId);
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

    suppressTrigger(triggerId: string): void {
      const prev = store.getSnapshot();
      const existsInInherited = prev.inheritedFolded.triggers.some((trig) => trig.id === triggerId);
      if (existsInInherited) {
        this.maskDraftTrigger(triggerId);
      } else {
        this.removeDraftTriggerKey(triggerId);
      }
    },

    restoreTrigger(triggerId: string): void {
      this.removeDraftTriggerKey(triggerId);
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

    toggleCapability(capabilityId: string, enabled: boolean): void {
      const prev = store.getSnapshot();
      const inheritedActive = Object.hasOwn(prev.inheritedFolded.capabilities, capabilityId);
      mutateActiveDraft((draft) => {
        const nextCaps: Record<string, CapabilityConfigValue | null> = {
          ...(draft.capabilities ?? {}),
        };
        if (inheritedActive === enabled) {
          delete nextCaps[capabilityId];
        } else if (!inheritedActive && enabled) {
          nextCaps[capabilityId] = defaultEnabledCapabilityValue(capabilityId);
        } else {
          // Inherited active && !enabled -> explicitly mask inherited capability with `null`
          nextCaps[capabilityId] = null;
        }
        const { capabilities: _removed, ...rest } = draft;
        return Object.keys(nextCaps).length > 0 ? { ...rest, capabilities: nextCaps } : rest;
      });
    },

    promoteToRecipeAndEnableOpenings(): void {
      mutateActiveDraft((draft) => {
        const nextCaps: Record<string, CapabilityConfigValue | null> = {
          ...(draft.capabilities ?? {}),
        };
        const existingOpenings = nextCaps[BUILTIN_CAPABILITY_IDS.openings];
        if (
          existingOpenings === undefined ||
          existingOpenings === false ||
          existingOpenings === null
        ) {
          nextCaps[BUILTIN_CAPABILITY_IDS.openings] = defaultEnabledCapabilityValue(
            BUILTIN_CAPABILITY_IDS.openings,
          );
        }
        return {
          ...draft,
          kind: 'vrecipe',
          capabilities: nextCaps,
        };
      });
    },

    upsertDraftScript(scriptId: string, script: Readonly<SandboxMechanicScriptDef>): void {
      const cleanId = scriptId.trim();
      if (cleanId.length === 0) {
        return;
      }
      const cleanDesc = script.description?.trim();
      mutateActiveDraft((draft) => ({
        ...draft,
        scripts: {
          ...(draft.scripts ?? {}),
          [cleanId]: {
            id: cleanId,
            ...(cleanDesc !== undefined && cleanDesc.length > 0 ? { description: cleanDesc } : {}),
            code: script.code,
          },
        },
      }));
    },

    maskDraftScript(scriptId: string): void {
      const cleanId = scriptId.trim();
      if (cleanId.length === 0) {
        return;
      }
      mutateActiveDraft((draft) => ({
        ...draft,
        scripts: {
          ...(draft.scripts ?? {}),
          [cleanId]: null,
        },
      }));
    },

    removeDraftScriptKey(scriptId: string): void {
      mutateActiveDraft((draft) => {
        if (draft.scripts === undefined || !Object.hasOwn(draft.scripts, scriptId)) {
          return draft;
        }
        const nextScripts: Record<string, SandboxMechanicScriptDef | null> = { ...draft.scripts };
        delete nextScripts[scriptId];
        const { scripts: _removed, ...rest } = draft;
        return Object.keys(nextScripts).length > 0 ? { ...rest, scripts: nextScripts } : rest;
      });
    },

    upsertDraftTable(tableKey: string, data: JsonObject): void {
      const cleanKey = tableKey.trim();
      if (cleanKey.length === 0) {
        return;
      }
      mutateActiveDraft((draft) => ({
        ...draft,
        tables: {
          ...(draft.tables ?? {}),
          [cleanKey]: data,
        },
      }));
    },

    maskDraftTable(tableKey: string): void {
      const cleanKey = tableKey.trim();
      if (cleanKey.length === 0) {
        return;
      }
      mutateActiveDraft((draft) => ({
        ...draft,
        tables: {
          ...(draft.tables ?? {}),
          [cleanKey]: null,
        },
      }));
    },

    removeDraftTableKey(tableKey: string): void {
      mutateActiveDraft((draft) => {
        if (draft.tables === undefined || !Object.hasOwn(draft.tables, tableKey)) {
          return draft;
        }
        const nextTables: Record<string, JsonObject | null> = { ...draft.tables };
        delete nextTables[tableKey];
        const { tables: _removed, ...rest } = draft;
        return Object.keys(nextTables).length > 0 ? { ...rest, tables: nextTables } : rest;
      });
    },

    setDraftSandboxUi(surface: SandboxUiSurfaceDef | null | undefined): void {
      mutateActiveDraft((draft) => {
        const { sandboxUi: _removed, ...rest } = draft;
        if (surface === undefined) {
          return rest;
        }
        return { ...rest, sandboxUi: surface };
      });
    },

    setDraftPermissions(permissions: SandboxPermissionsDef | null | undefined): void {
      mutateActiveDraft((draft) => {
        const { permissions: _removed, ...rest } = draft;
        if (permissions === undefined) {
          return rest;
        }
        return { ...rest, permissions };
      });
    },

    setDraftRemoteInput(layerId: LayerId, lock: RemoteLayerInputLock | undefined): void {
      mutateActiveDraft((draft) => {
        const nextInputs: Record<LayerId, RemoteLayerInputLock> = {
          ...(draft.remoteInputs ?? {}),
        };
        if (lock === undefined) {
          delete nextInputs[layerId];
        } else {
          nextInputs[layerId] = lock;
        }
        const { remoteInputs: _removed, ...rest } = draft;
        return Object.keys(nextInputs).length > 0 ? { ...rest, remoteInputs: nextInputs } : rest;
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

    getPreviewRpcPayload(): VirtualismRpcRequest<'layers/previewStack'> {
      const prev = store.getSnapshot();
      return computePreviewRpcPayload(prev.activeWork, prev.baseEntryIds);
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
