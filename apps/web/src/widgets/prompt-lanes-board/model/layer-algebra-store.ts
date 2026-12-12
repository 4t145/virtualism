import {
  BUILTIN_CAPABILITY_IDS,
  type CapabilityConfigValue,
  DomainError,
  type FoldedLayerComposition,
  foldLayerStack,
  isProjectLocalLayer,
  isTopLevelProject,
  type JsonObject,
  type LayerId,
  type LayerKind,
  type LayerProvenanceEntry,
  type LayerSectionPatch,
  type LayerTriggerPatch,
  linearizeLayerIncludes,
  normalizeFolderPath,
  normalizeLayerTags,
  normalizeSectionAnchors,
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
const DEFAULT_UNTITLED_RPC_TITLE = 'Untitled Project';
const DEFAULT_LAYER_VERSION = '1.0.0';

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

export type AutoSaveStatus = 'saved' | 'saving' | 'error';

export type StudioStackFocus =
  | { readonly kind: 'merged' }
  | { readonly kind: 'self' }
  | { readonly kind: 'local-layer'; readonly layerId: LayerId }
  | { readonly kind: 'base'; readonly layerId: LayerId };

export interface ActiveLayerEditorState {
  readonly isNew: boolean;
  readonly originalId?: LayerId;
  readonly draft: PromptLayerDef;
  readonly isDirty: boolean;
  readonly hasCustomId: boolean;
}

export interface FocusedLocalLayerContext {
  readonly layer: PromptLayerDef;
  readonly inheritedFolded: FoldedLayerComposition;
  readonly effectiveFolded: FoldedLayerComposition;
  readonly stateTreeDiff: TreeDiffResult;
  readonly capabilityDiffs: readonly CapabilityDiffEntry[];
  readonly sectionDiffs: Readonly<Record<string, SectionDiffEntry>>;
  readonly triggerDiffs: Readonly<Record<string, TriggerDiffEntry>>;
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

export interface DirtyLayersBatchPayload {
  readonly layers: readonly PromptLayerDef[];
  readonly versions: ReadonlyMap<LayerId, number>;
}

export interface OpenLayerOptions {
  readonly focus?: StudioStackFocus;
  readonly tab?: StudioPrimitiveKey;
}

export interface ExternalLayerMutationsInput {
  readonly mutatedLayers?: readonly PromptLayerDef[];
  readonly deletedLayerIds?: readonly LayerId[];
}

export interface LayerAlgebraWorkbenchState {
  readonly catalog: readonly PromptLayerDef[];
  /** Active workspace root (`vrecipe` Project or standalone `vlayer` Shared Library module). */
  readonly activeWork: ActiveLayerEditorState;
  readonly focus: StudioStackFocus;
  readonly activePrimitiveTab: StudioPrimitiveKey;

  /** Computed context when `focus.kind === 'local-layer'` (in-place project-local layer edit). */
  readonly focusedLocalLayer?: FocusedLocalLayerContext;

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

  // Real-time Auto-Save telemetry
  readonly dirtyLayerIds: readonly LayerId[];
  readonly dirtyRevision: number;
  readonly savedRevision: number;
  readonly autoSaveStatus: AutoSaveStatus;
  readonly autoSaveError?: string;

  readonly estimatedPrefixTokens: number;
  readonly hostCompiledTier0?: string;
  readonly foldError?: LayerFoldError;
  readonly gateRejection?: Tier0GateViolation;
  readonly revision: number;
}

export interface LayerAlgebraWorkbenchStore extends ObservableSnapshot<LayerAlgebraWorkbenchState> {
  loadCatalog(layers: readonly PromptLayerDef[], initialBaseStack?: readonly LayerId[]): void;

  // Document & Project Lifecycle
  startCreateNewLayer(
    options?: Readonly<{ readonly folder?: string; readonly kind?: LayerKind }>,
  ): void;
  openLayerForEditing(
    layerId: LayerId,
    tabOrOptions?: StudioPrimitiveKey | Readonly<OpenLayerOptions>,
  ): boolean;
  openProjectLocalLayer(
    projectId: LayerId,
    localLayerId: LayerId,
    tab?: StudioPrimitiveKey,
  ): boolean;
  openWorkWithBaseStack(layerIds: readonly LayerId[]): void;
  pushToWorkBaseStack(layerId: LayerId): boolean;
  resetActiveWorkDraft(): void;
  applySavedWork(savedLayer: PromptLayerDef): void;
  applyCreatedRootLayer(savedLayer: PromptLayerDef): void;
  applyPersistedLayers(
    savedLayers: readonly PromptLayerDef[],
    options?: Readonly<{ readonly activeRootId?: LayerId; readonly focus?: StudioStackFocus }>,
  ): void;
  applyExternalLayerMutations(input: Readonly<ExternalLayerMutationsInput>): void;
  removeCatalogLayer(layerId: LayerId): void;
  removeCatalogLayers(layerIds: readonly LayerId[]): void;

  // Real-Time Auto-Save Coordination
  getDirtyLayersForSave(fallbackTitle?: string): DirtyLayersBatchPayload;
  markLayersSaved(
    savedLayers: readonly PromptLayerDef[],
    sentVersions: ReadonlyMap<LayerId, number>,
  ): void;
  setAutoSaveStatus(status: AutoSaveStatus, error?: string): void;

  // Studio Stack Focus & Primitive Tabs
  selectSelfLayer(tab?: StudioPrimitiveKey): void;
  selectMergedOverview(tab?: StudioPrimitiveKey): void;
  selectLocalLayer(layerId: LayerId, tab?: StudioPrimitiveKey): void;
  selectBaseLayer(layerId: LayerId, tab?: StudioPrimitiveKey): void;
  selectStackLayer(layerId: LayerId, tab?: StudioPrimitiveKey): void;
  setActivePrimitiveTab(tab: StudioPrimitiveKey): void;

  // Underneath Stack Manipulation (`activeWork.draft.includes`)
  addBaseLayer(depId: LayerId): boolean;
  removeBaseLayer(depId: LayerId): void;
  moveBaseLayer(depId: LayerId, direction: 'up' | 'down'): void;
  reorderBaseLayer(sourceId: LayerId, targetEntryIndex: number): void;
  clearBaseLayers(): void;

  // Direct Editing on focused editable layer (`activeWork.draft` or owned `local-layer`)
  updateDraftMeta(patch: Readonly<DraftLayerMetaPatch>): void;
  upsertDraftSection(sectionId: string, patch: Readonly<LayerSectionPatch>): boolean;
  maskDraftSection(sectionId: string): void;
  removeDraftSectionKey(sectionId: string): void;
  reorderDraftSection(sourceId: string, targetIndex: number): void;
  moveDraftSection(sectionId: string, direction: 'up' | 'down'): void;
  suppressSection(sectionId: string): void;
  restoreSection(sectionId: string): void;
  upsertDraftTrigger(triggerId: string, patch: Readonly<LayerTriggerPatch>): void;
  maskDraftTrigger(triggerId: string): void;
  removeDraftTriggerKey(triggerId: string): void;
  reorderDraftTrigger(sourceId: string, targetIndex: number): void;
  moveDraftTrigger(triggerId: string, direction: 'up' | 'down'): void;
  suppressTrigger(triggerId: string): void;
  restoreTrigger(triggerId: string): void;
  reorderMergedSection(sourceId: string, targetIndex: number): void;
  moveMergedSection(sectionId: string, direction: 'up' | 'down'): void;
  resetRootSectionOrder(): void;
  upsertDraftStateField(fieldKey: string, schema: StateFieldSchema | null): void;
  removeDraftStateFieldKey(fieldKey: string): void;
  setDraftInitialStateMerge(initialStateMerge: JsonObject | undefined): void;
  mountCapability(capId: string, initialValue: CapabilityConfigValue): void;
  setDraftCapabilityConfig(capId: string, value: CapabilityConfigValue | null): void;
  maskDraftCapability(capId: string): void;
  removeDraftCapabilityKey(capId: string): void;
  promoteToRecipe(): void;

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

export type ListDropEdge = 'top' | 'bottom';

/**
 * Translates a top-to-bottom visual drop (`index 0` on screen = `index 0` in `ids`)
 * into the target array splice index, returning `null` when the drop is a no-op.
 */
export function computeListDropTargetIndex(
  ids: readonly string[],
  sourceId: string,
  targetId: string,
  edge: ListDropEdge,
): number | null {
  const n = ids.length;
  if (n <= 1 || sourceId === targetId) {
    return null;
  }
  const sourceIdx = ids.indexOf(sourceId);
  const targetIdx = ids.indexOf(targetId);
  if (sourceIdx === -1 || targetIdx === -1) {
    return null;
  }
  const nextIdx =
    edge === 'top'
      ? sourceIdx < targetIdx
        ? targetIdx - 1
        : targetIdx
      : sourceIdx < targetIdx
        ? targetIdx
        : targetIdx + 1;
  if (nextIdx < 0 || nextIdx >= n || nextIdx === sourceIdx) {
    return null;
  }
  return nextIdx;
}

function reorderRecordEntry<V>(
  record: Readonly<Record<string, V>> | undefined,
  sourceKey: string,
  targetIndex: number,
): Record<string, V> | null {
  if (record === undefined) {
    return null;
  }
  const entries = Object.entries(record);
  if (entries.length <= 1) {
    return null;
  }
  const sourceIndex = entries.findIndex(([key]) => key === sourceKey);
  if (sourceIndex === -1) {
    return null;
  }
  const clampedTarget = Math.max(0, Math.min(entries.length - 1, Math.trunc(targetIndex)));
  if (clampedTarget === sourceIndex) {
    return null;
  }
  const [moved] = entries.splice(sourceIndex, 1);
  if (moved === undefined) {
    return null;
  }
  entries.splice(clampedTarget, 0, moved);
  const next: Record<string, V> = {};
  for (const [k, v] of entries) {
    next[k] = v;
  }
  return next;
}

/**
 * Returns true iff `draft` defines any own primitive patches beyond `includes` and metadata.
 */
export function hasOwnLayerPatches(draft: Readonly<PromptLayerDef>): boolean {
  if (draft.sectionOrder === null) {
    return true;
  }
  if (
    draft.sectionOrder !== undefined &&
    normalizeSectionAnchors(draft.sectionOrder) !== undefined
  ) {
    return true;
  }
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

export function normalizePromptLayer(layer: Readonly<PromptLayerDef>): PromptLayerDef {
  const cleanSummary = layer.summary?.trim();
  const isLocal = layer.ownerProjectId !== undefined;
  const resolvedKind: LayerKind = isLocal ? 'vlayer' : resolveLayerKind(layer);
  const normalizedFolder = isLocal ? undefined : tryNormalizeFolderPath(layer.folder);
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
  const normalizedSectionOrder: readonly string[] | null | undefined =
    layer.sectionOrder === null
      ? null
      : layer.sectionOrder !== undefined
        ? normalizeSectionAnchors(layer.sectionOrder)
        : undefined;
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
    ...(layer.ownerProjectId !== undefined ? { ownerProjectId: layer.ownerProjectId } : {}),
    ...(normalizedFolder !== undefined ? { folder: normalizedFolder } : {}),
    ...(normalizedTags !== undefined ? { tags: normalizedTags } : {}),
    ...(hasIncludes ? { includes: dedupedIncludes } : {}),
    ...(hasRemoteInputs && layer.remoteInputs !== undefined
      ? { remoteInputs: layer.remoteInputs }
      : {}),
    ...(normalizedSectionOrder !== undefined ? { sectionOrder: normalizedSectionOrder } : {}),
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

function sanitizeLayerForPersistence(
  layer: Readonly<PromptLayerDef>,
  fallbackTitle: string,
): PromptLayerDef {
  const normalized = normalizePromptLayer(layer);
  const safeTitle =
    normalized.title.trim().length > 0
      ? normalized.title.trim()
      : fallbackTitle.trim().length > 0
        ? fallbackTitle.trim()
        : normalized.id;
  const safeVersion =
    normalized.version.trim().length > 0 ? normalized.version.trim() : DEFAULT_LAYER_VERSION;
  return {
    ...normalized,
    title: safeTitle,
    version: safeVersion,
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
  const kind: LayerKind = options?.kind ?? (hasBases ? 'vrecipe' : 'vrecipe');
  const normalizedFolder = tryNormalizeFolderPath(options?.folder);
  const id = deriveLayerSlugId('', kind === 'vrecipe' ? 'project' : 'layer', existingIds);

  const draft: PromptLayerDef = normalizePromptLayer({
    id,
    version: DEFAULT_LAYER_VERSION,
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
    draft.version !== DEFAULT_LAYER_VERSION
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

function upsertLayerInCatalog(
  catalog: readonly PromptLayerDef[],
  updated: PromptLayerDef,
): readonly PromptLayerDef[] {
  let found = false;
  const next = catalog.map((item) => {
    if (item.id === updated.id) {
      found = true;
      return updated;
    }
    return item;
  });
  return found ? next : [...next, updated];
}

function computeWorkbenchSnapshot(
  catalog: readonly PromptLayerDef[],
  rawActiveWork: ActiveLayerEditorState,
  focus: StudioStackFocus,
  activePrimitiveTab: StudioPrimitiveKey,
  dirtyLayerIds: readonly LayerId[],
  dirtyRevision: number,
  savedRevision: number,
  autoSaveStatus: AutoSaveStatus,
  autoSaveError: string | undefined,
  revision: number,
  gateRejection?: Tier0GateViolation,
): LayerAlgebraWorkbenchState {
  const catalogMap = new Map<LayerId, PromptLayerDef>();
  for (const layer of catalog) {
    catalogMap.set(layer.id, layer);
  }

  const dirtySet = new Set<LayerId>(dirtyLayerIds);

  let resolvedWork: ActiveLayerEditorState = rawActiveWork;
  if (!resolvedWork.isNew) {
    const saved =
      resolvedWork.originalId !== undefined ? catalogMap.get(resolvedWork.originalId) : undefined;
    if (saved !== undefined) {
      resolvedWork = {
        ...resolvedWork,
        draft: saved,
        isDirty: dirtySet.has(saved.id),
      };
    } else {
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

  // Validate & resolve focus mode (`local-layer` vs `base` vs `self` fallback)
  let resolvedFocus: StudioStackFocus = focus;
  if (resolvedFocus.kind === 'local-layer') {
    const target = catalogMap.get(resolvedFocus.layerId);
    if (target === undefined || !isProjectLocalLayer(target, resolvedWork.draft.id)) {
      resolvedFocus = { kind: 'self' };
    }
  } else if (resolvedFocus.kind === 'base') {
    const target = catalogMap.get(resolvedFocus.layerId);
    if (target !== undefined && isProjectLocalLayer(target, resolvedWork.draft.id)) {
      resolvedFocus = { kind: 'local-layer', layerId: target.id };
    } else {
      const stillValid =
        target !== undefined && linearizedBaseLayers.some((layer) => layer.id === target.id);
      if (!stillValid) {
        resolvedFocus = { kind: 'self' };
      }
    }
  }

  // Compute in-place diffs & inherited context when editing a Project-Local Layer
  let focusedLocalLayer: FocusedLocalLayerContext | undefined;
  if (resolvedFocus.kind === 'local-layer') {
    const localLayer = catalogMap.get(resolvedFocus.layerId);
    if (localLayer !== undefined) {
      const stackIdx = linearizedBaseLayers.findIndex((item) => item.id === localLayer.id);
      const localInheritedLayers = stackIdx >= 0 ? linearizedBaseLayers.slice(0, stackIdx) : [];
      const effectiveLocalForFold: PromptLayerDef = {
        ...localLayer,
        title: localLayer.title.trim().length > 0 ? localLayer.title.trim() : localLayer.id,
      };
      const localInheritedFolded =
        localInheritedLayers.length > 0 ? foldLayerStack(localInheritedLayers) : EMPTY_FOLDED;
      const localEffectiveFolded = foldLayerStack([...localInheritedLayers, effectiveLocalForFold]);

      focusedLocalLayer = {
        layer: localLayer,
        inheritedFolded: localInheritedFolded,
        effectiveFolded: localEffectiveFolded,
        stateTreeDiff: computeSingleLayerStateTreeDiff(
          localInheritedLayers,
          effectiveLocalForFold,
          localEffectiveFolded.stateContract,
        ),
        capabilityDiffs: computeSingleLayerCapabilityDiffs(
          localInheritedLayers,
          effectiveLocalForFold,
        ),
        sectionDiffs: computeSingleLayerSectionDiffs(localInheritedLayers, effectiveLocalForFold),
        triggerDiffs: computeSingleLayerTriggerDiffs(localInheritedLayers, effectiveLocalForFold),
      };
    }
  }

  return {
    catalog,
    activeWork: resolvedWork,
    focus: resolvedFocus,
    activePrimitiveTab,
    ...(focusedLocalLayer !== undefined ? { focusedLocalLayer } : {}),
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
    dirtyLayerIds,
    dirtyRevision,
    savedRevision,
    autoSaveStatus,
    ...(autoSaveError !== undefined ? { autoSaveError } : {}),
    estimatedPrefixTokens: estimateFoldedPrefixTokens(folded),
    ...(foldError !== undefined ? { foldError } : {}),
    ...(gateRejection !== undefined ? { gateRejection } : {}),
    revision,
  };
}

function computePreviewRpcPayload(
  activeWork: Readonly<ActiveLayerEditorState>,
  baseEntryIds: readonly LayerId[],
  dirtyLayerIds: readonly LayerId[],
): VirtualismRpcRequest<'layers/previewStack'> {
  const baseIds = [...baseEntryIds];

  // Clean saved catalog root with no unsaved edits -> compile/launch directly by saved ID
  if (!activeWork.isNew && dirtyLayerIds.length === 0) {
    return { entryLayerIds: [activeWork.draft.id] };
  }

  // Unsaved work with no own patches -> pure 0-layer chat or base stack
  if (activeWork.isNew && !hasOwnLayerPatches(activeWork.draft)) {
    return { entryLayerIds: baseIds };
  }

  // Unsaved or dirty edits on top root -> linearize base stack + append stripped `draftTopLayer`
  const { includes: _strippedIncludes, ...draftWithoutIncludes } = activeWork.draft;
  const safeTitle = activeWork.draft.title.trim() || DEFAULT_UNTITLED_RPC_TITLE;
  const safeVersion = activeWork.draft.version.trim() || DEFAULT_LAYER_VERSION;
  const draftTopLayer: PromptLayerDef = {
    ...draftWithoutIncludes,
    title: safeTitle,
    version: safeVersion,
  };
  return {
    entryLayerIds: baseIds,
    draftTopLayer,
  };
}

/**
 * React-free Project-Centric IDE workbench store powering `PromptLanesBoardWidget`.
 * Tracks the active workspace root (`vrecipe` Project or standalone `vlayer`), in-place
 * editing of owned Project-Local Layers (`ownerProjectId === root.id`), and monotonic
 * per-layer dirty versions for race-free real-time `layers/saveBatch` auto-saving.
 */
export function createLayerAlgebraStore(): LayerAlgebraWorkbenchStore {
  const dirtyVersions = new Map<LayerId, number>();
  const clearedTitleIds = new Set<LayerId>();
  let mutationSeq = 0;

  const initialWork = createBlankWork([]);
  const initialSnapshot = computeWorkbenchSnapshot(
    [],
    initialWork,
    { kind: 'self' },
    'sections',
    [],
    0,
    0,
    'saved',
    undefined,
    0,
  );

  const store = createObservableStore<LayerAlgebraWorkbenchState>(initialSnapshot);

  const recompute = (
    next: Readonly<{
      catalog?: readonly PromptLayerDef[];
      activeWork?: ActiveLayerEditorState;
      focus?: StudioStackFocus;
      activePrimitiveTab?: StudioPrimitiveKey;
      dirtyRevision?: number;
      savedRevision?: number;
      autoSaveStatus?: AutoSaveStatus;
      autoSaveError?: string | undefined;
      gateRejection?: Tier0GateViolation | undefined;
    }>,
  ): void => {
    const prev = store.getSnapshot();
    const prevPreviewSig = `${prev.savedRevision}:${JSON.stringify(
      computePreviewRpcPayload(prev.activeWork, prev.baseEntryIds, prev.dirtyLayerIds),
    )}`;
    const catalog = next.catalog ?? prev.catalog;
    const activeWork = next.activeWork ?? prev.activeWork;
    const focus = next.focus ?? prev.focus;
    const activePrimitiveTab = next.activePrimitiveTab ?? prev.activePrimitiveTab;
    const dirtyLayerIds = [...dirtyVersions.keys()];
    const dirtyRevision = next.dirtyRevision ?? prev.dirtyRevision;
    const savedRevision = next.savedRevision ?? prev.savedRevision;
    const autoSaveStatus = next.autoSaveStatus ?? prev.autoSaveStatus;
    const autoSaveError = Object.hasOwn(next, 'autoSaveError')
      ? next.autoSaveError
      : prev.autoSaveError;
    const gateRejection = Object.hasOwn(next, 'gateRejection') ? next.gateRejection : undefined;

    const computed = computeWorkbenchSnapshot(
      catalog,
      activeWork,
      focus,
      activePrimitiveTab,
      dirtyLayerIds,
      dirtyRevision,
      savedRevision,
      autoSaveStatus,
      autoSaveError,
      prev.revision + 1,
      gateRejection,
    );
    const nextPreviewSig = `${computed.savedRevision}:${JSON.stringify(
      computePreviewRpcPayload(computed.activeWork, computed.baseEntryIds, computed.dirtyLayerIds),
    )}`;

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

  /**
   * Mutates the active workspace root (`activeWork.draft`). Used for stack operations
   * (`includes`) and root edits (`focus.kind === 'self' | 'merged'`).
   */
  const mutateRootLayer = (
    updater: (draft: PromptLayerDef) => PromptLayerDef,
    extra?: Readonly<{ hasCustomId?: boolean; focus?: StudioStackFocus }>,
  ): void => {
    const prev = store.getSnapshot();
    const nextDraft = normalizePromptLayer(updater(prev.activeWork.draft));
    let nextCatalog = prev.catalog;
    let nextDirtyRev = prev.dirtyRevision;

    if (!prev.activeWork.isNew) {
      nextCatalog = upsertLayerInCatalog(prev.catalog, nextDraft);
      mutationSeq += 1;
      dirtyVersions.set(nextDraft.id, mutationSeq);
      nextDirtyRev += 1;
    }

    const nextWork: ActiveLayerEditorState = {
      ...prev.activeWork,
      draft: nextDraft,
      isDirty: true,
      ...(extra?.hasCustomId !== undefined ? { hasCustomId: extra.hasCustomId } : {}),
    };

    recompute({
      catalog: nextCatalog,
      activeWork: nextWork,
      ...(extra?.focus !== undefined ? { focus: extra.focus } : {}),
      dirtyRevision: nextDirtyRev,
      autoSaveError: undefined,
      gateRejection: undefined,
    });
  };

  const getFocusedEditableLayer = (
    snap: Readonly<LayerAlgebraWorkbenchState>,
  ): PromptLayerDef | undefined => {
    if (snap.focus.kind === 'base') {
      return undefined;
    }
    if (snap.focus.kind === 'local-layer') {
      return snap.focusedLocalLayer?.layer;
    }
    return snap.activeWork.draft;
  };

  /**
   * Mutates the currently focused editable layer:
   * - `focus.kind === 'local-layer'` -> edits the owned Project-Local Layer in `catalog` in-place
   * - `focus.kind === 'self' | 'merged'` -> edits `activeWork.draft`
   * - `focus.kind === 'base'` -> read-only protected no-op!
   */
  const mutateFocusedEditableLayer = (updater: (layer: PromptLayerDef) => PromptLayerDef): void => {
    const prev = store.getSnapshot();
    if (prev.focus.kind === 'base') {
      return;
    }
    if (prev.focus.kind === 'local-layer') {
      const targetId = prev.focus.layerId;
      const existing = prev.catalog.find((item) => item.id === targetId);
      if (existing === undefined || !isProjectLocalLayer(existing, prev.activeWork.draft.id)) {
        return;
      }
      const ownerProjectId = existing.ownerProjectId;
      const nextLocal = normalizePromptLayer({
        ...updater(existing),
        id: existing.id,
        ...(ownerProjectId !== undefined ? { ownerProjectId } : {}),
      });
      const nextCatalog = upsertLayerInCatalog(prev.catalog, nextLocal);
      mutationSeq += 1;
      dirtyVersions.set(nextLocal.id, mutationSeq);
      recompute({
        catalog: nextCatalog,
        dirtyRevision: prev.dirtyRevision + 1,
        autoSaveError: undefined,
        gateRejection: undefined,
      });
      return;
    }
    mutateRootLayer(updater);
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
      const prevMap = new Map<LayerId, PromptLayerDef>();
      for (const layer of prev.catalog) {
        prevMap.set(layer.id, layer);
      }

      // Preserve any locally dirty layers (and intentionally cleared inline titles) so
      // background server refreshes / `onLayersPersisted` echoes never clobber active edits.
      const mergedMap = new Map<LayerId, PromptLayerDef>();
      for (const serverLayer of layers) {
        const cleaned = normalizePromptLayer(serverLayer);
        if (dirtyVersions.has(cleaned.id)) {
          const localDirty = prevMap.get(cleaned.id);
          mergedMap.set(cleaned.id, localDirty ?? cleaned);
        } else if (clearedTitleIds.has(cleaned.id)) {
          const preservedTitle = prevMap.get(cleaned.id)?.title ?? '';
          mergedMap.set(cleaned.id, { ...cleaned, title: preservedTitle });
        } else {
          mergedMap.set(cleaned.id, cleaned);
        }
      }
      for (const dirtyId of dirtyVersions.keys()) {
        if (!mergedMap.has(dirtyId)) {
          const localDirty = prevMap.get(dirtyId);
          if (localDirty !== undefined) {
            mergedMap.set(dirtyId, localDirty);
          }
        }
      }

      const nextCatalog = [...mergedMap.values()];
      const existingIds = nextCatalog.map((layer) => layer.id);

      if (initialBaseStack !== undefined) {
        clearedTitleIds.clear();
        const validIds = dedupeValidLayerIds(initialBaseStack, mergedMap);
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
      if (nextWork.isNew && !nextWork.hasCustomId && mergedMap.has(nextWork.draft.id)) {
        const prefix = resolveLayerKind(nextWork.draft) === 'vrecipe' ? 'project' : 'layer';
        const nonCollidingId = deriveLayerSlugId(nextWork.draft.title, prefix, existingIds);
        if (clearedTitleIds.delete(nextWork.draft.id)) {
          clearedTitleIds.add(nonCollidingId);
        }
        nextWork = {
          ...nextWork,
          draft: { ...nextWork.draft, id: nonCollidingId },
        };
      } else if (!nextWork.isNew && !dirtyVersions.has(nextWork.draft.id)) {
        const refreshed = mergedMap.get(nextWork.draft.id);
        if (refreshed !== undefined) {
          const preservedDraft = clearedTitleIds.has(nextWork.draft.id)
            ? {
                ...refreshed,
                title:
                  prev.activeWork.draft.title.trim().length === 0
                    ? prev.activeWork.draft.title
                    : '',
              }
            : refreshed;
          nextWork = {
            ...nextWork,
            draft: preservedDraft,
            isDirty: false,
          };
        }
      }

      recompute({
        catalog: nextCatalog,
        activeWork: nextWork,
        gateRejection: undefined,
      });
    },

    startCreateNewLayer(
      options?: Readonly<{ readonly folder?: string; readonly kind?: LayerKind }>,
    ): void {
      clearedTitleIds.clear();
      const prev = store.getSnapshot();
      const blankWork = createBlankWork(
        prev.catalog.map((l) => l.id),
        {
          ...(options?.folder !== undefined ? { folder: options.folder } : {}),
          kind: options?.kind ?? 'vlayer',
        },
      );
      recompute({
        activeWork: blankWork,
        focus: { kind: 'self' },
        activePrimitiveTab: 'sections',
        gateRejection: undefined,
      });
    },

    openLayerForEditing(
      layerId: LayerId,
      tabOrOptions?: StudioPrimitiveKey | Readonly<OpenLayerOptions>,
    ): boolean {
      const prev = store.getSnapshot();
      const target = prev.catalog.find((layer) => layer.id === layerId);
      if (target === undefined) {
        return false;
      }

      const options: OpenLayerOptions | undefined =
        typeof tabOrOptions === 'string' ? { tab: tabOrOptions } : tabOrOptions;

      // If caller points directly at a project-local layer, open its owning project & focus in-place!
      if (target.ownerProjectId !== undefined) {
        return this.openProjectLocalLayer(target.ownerProjectId, target.id, options?.tab);
      }

      clearedTitleIds.clear();
      const cleanedDraft = normalizePromptLayer(structuredClone(target));
      const nextWork: ActiveLayerEditorState = {
        isNew: false,
        originalId: target.id,
        draft: cleanedDraft,
        isDirty: dirtyVersions.has(target.id),
        hasCustomId: true,
      };
      recompute({
        activeWork: nextWork,
        focus: options?.focus ?? { kind: 'self' },
        ...(options?.tab !== undefined ? { activePrimitiveTab: options.tab } : {}),
        gateRejection: undefined,
      });
      return true;
    },

    openProjectLocalLayer(
      projectId: LayerId,
      localLayerId: LayerId,
      tab?: StudioPrimitiveKey,
    ): boolean {
      const prev = store.getSnapshot();
      const project = prev.catalog.find((layer) => layer.id === projectId);
      const localLayer = prev.catalog.find((layer) => layer.id === localLayerId);
      if (
        project === undefined ||
        localLayer === undefined ||
        !isProjectLocalLayer(localLayer, project.id)
      ) {
        return false;
      }
      clearedTitleIds.clear();
      const nextWork: ActiveLayerEditorState = {
        isNew: false,
        originalId: project.id,
        draft: normalizePromptLayer(structuredClone(project)),
        isDirty: dirtyVersions.has(project.id),
        hasCustomId: true,
      };
      recompute({
        activeWork: nextWork,
        focus: { kind: 'local-layer', layerId: localLayer.id },
        ...(tab !== undefined ? { activePrimitiveTab: tab } : {}),
        gateRejection: undefined,
      });
      return true;
    },

    openWorkWithBaseStack(layerIds: readonly LayerId[]): void {
      clearedTitleIds.clear();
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

        mutateRootLayer(
          (draft) => ({
            ...draft,
            ...(shouldPromoteToRecipe ? { kind: 'vrecipe' } : {}),
            includes: nextIncludes,
          }),
          { focus: { kind: 'merged' } },
        );
        return true;
      }

      // When editing a persisted root, add `layerId` onto the active root stack if cycle-free
      const added = this.addBaseLayer(layerId);
      if (added) {
        this.selectMergedOverview();
      }
      return added;
    },

    resetActiveWorkDraft(): void {
      const prev = store.getSnapshot();
      if (prev.activeWork.isNew) {
        clearedTitleIds.delete(prev.activeWork.draft.id);
        const blank = createBlankWork(prev.catalog.map((l) => l.id));
        recompute({
          activeWork: blank,
          focus: { kind: 'self' },
          gateRejection: undefined,
        });
      }
    },

    applySavedWork(savedLayer: PromptLayerDef): void {
      this.applyCreatedRootLayer(savedLayer);
    },

    applyCreatedRootLayer(savedLayer: PromptLayerDef): void {
      const prev = store.getSnapshot();
      const cleanedSaved = normalizePromptLayer(structuredClone(savedLayer));
      dirtyVersions.delete(cleanedSaved.id);
      clearedTitleIds.clear();
      const nextCatalog = upsertLayerInCatalog(prev.catalog, cleanedSaved);
      const nextWork: ActiveLayerEditorState = {
        isNew: false,
        originalId: cleanedSaved.id,
        draft: cleanedSaved,
        isDirty: false,
        hasCustomId: true,
      };
      recompute({
        catalog: nextCatalog,
        activeWork: nextWork,
        focus: { kind: 'self' },
        activePrimitiveTab: 'sections',
        savedRevision: prev.savedRevision + 1,
        autoSaveStatus: dirtyVersions.size === 0 ? 'saved' : prev.autoSaveStatus,
        autoSaveError: undefined,
        gateRejection: undefined,
      });
    },

    applyPersistedLayers(
      savedLayers: readonly PromptLayerDef[],
      options?: Readonly<{ readonly activeRootId?: LayerId; readonly focus?: StudioStackFocus }>,
    ): void {
      const prev = store.getSnapshot();
      let nextCatalog = prev.catalog;
      for (const saved of savedLayers) {
        const cleaned = normalizePromptLayer(structuredClone(saved));
        dirtyVersions.delete(cleaned.id);
        if (cleaned.title.trim().length > 0) {
          clearedTitleIds.delete(cleaned.id);
        }
        nextCatalog = upsertLayerInCatalog(nextCatalog, cleaned);
      }

      let nextWork = prev.activeWork;
      if (options?.activeRootId !== undefined) {
        const rootLayer = nextCatalog.find((item) => item.id === options.activeRootId);
        if (rootLayer !== undefined) {
          nextWork = {
            isNew: false,
            originalId: rootLayer.id,
            draft: rootLayer,
            isDirty: dirtyVersions.has(rootLayer.id),
            hasCustomId: true,
          };
        }
      }

      recompute({
        catalog: nextCatalog,
        activeWork: nextWork,
        ...(options?.focus !== undefined ? { focus: options.focus } : {}),
        savedRevision: prev.savedRevision + 1,
        autoSaveStatus: dirtyVersions.size === 0 ? 'saved' : prev.autoSaveStatus,
        autoSaveError: undefined,
        gateRejection: undefined,
      });
    },

    applyExternalLayerMutations(input: Readonly<ExternalLayerMutationsInput>): void {
      const mutatedLayers = input.mutatedLayers ?? [];
      const deletedLayerIds = input.deletedLayerIds ?? [];
      if (mutatedLayers.length === 0 && deletedLayerIds.length === 0) {
        return;
      }

      const prev = store.getSnapshot();
      let nextCatalog = prev.catalog;
      const mutatedMap = new Map<LayerId, PromptLayerDef>();

      for (const rawLayer of mutatedLayers) {
        const cleaned = normalizePromptLayer(structuredClone(rawLayer));
        dirtyVersions.delete(cleaned.id);
        if (rawLayer.title.trim().length > 0) {
          clearedTitleIds.delete(cleaned.id);
        }
        nextCatalog = upsertLayerInCatalog(nextCatalog, cleaned);
        mutatedMap.set(cleaned.id, cleaned);
      }

      const removedSet = new Set<LayerId>(deletedLayerIds);
      if (removedSet.size > 0) {
        for (const deletedId of removedSet) {
          dirtyVersions.delete(deletedId);
          clearedTitleIds.delete(deletedId);
          mutatedMap.delete(deletedId);
        }
        nextCatalog = nextCatalog
          .filter((item) => !removedSet.has(item.id))
          .map((item) => {
            if (item.includes === undefined || !item.includes.some((dep) => removedSet.has(dep))) {
              return item;
            }
            const filtered = item.includes.filter((dep) => !removedSet.has(dep));
            const { includes: _old, ...rest } = item;
            return normalizePromptLayer(
              filtered.length > 0 ? { ...rest, includes: filtered } : rest,
            );
          });
      }

      const activeId = prev.activeWork.draft.id;
      const activeWasRemoved =
        removedSet.has(activeId) ||
        (prev.activeWork.originalId !== undefined && removedSet.has(prev.activeWork.originalId));

      let nextWork: ActiveLayerEditorState = prev.activeWork;
      let nextFocus: StudioStackFocus | undefined;

      if (activeWasRemoved) {
        const fallbackRoot =
          nextCatalog.find((layer) => isTopLevelProject(layer)) ??
          nextCatalog.find((layer) => layer.ownerProjectId === undefined) ??
          nextCatalog[0];
        if (fallbackRoot !== undefined) {
          nextWork = {
            isNew: false,
            originalId: fallbackRoot.id,
            draft: fallbackRoot,
            isDirty: dirtyVersions.has(fallbackRoot.id),
            hasCustomId: true,
          };
        } else {
          nextWork = createBlankWork(nextCatalog.map((layer) => layer.id));
        }
        nextFocus = { kind: 'self' };
      } else {
        const updatedActive = mutatedMap.get(activeId);
        if (updatedActive !== undefined) {
          nextWork = {
            isNew: false,
            originalId: updatedActive.id,
            draft: updatedActive,
            isDirty: false,
            hasCustomId: true,
          };
        } else if (
          prev.activeWork.isNew &&
          removedSet.size > 0 &&
          prev.activeWork.draft.includes !== undefined
        ) {
          const filtered = prev.activeWork.draft.includes.filter((id) => !removedSet.has(id));
          const { includes: _removed, ...restDraft } = prev.activeWork.draft;
          nextWork = {
            ...prev.activeWork,
            draft: normalizePromptLayer(
              filtered.length > 0 ? { ...restDraft, includes: filtered } : restDraft,
            ),
          };
        }
      }

      recompute({
        catalog: nextCatalog,
        activeWork: nextWork,
        ...(nextFocus !== undefined ? { focus: nextFocus } : {}),
        savedRevision: prev.savedRevision + 1,
        autoSaveStatus: 'saved',
        autoSaveError: undefined,
        gateRejection: undefined,
      });
    },

    removeCatalogLayer(layerId: LayerId): void {
      this.removeCatalogLayers([layerId]);
    },

    removeCatalogLayers(layerIds: readonly LayerId[]): void {
      const prev = store.getSnapshot();
      if (layerIds.length === 0) {
        return;
      }
      const removedSet = new Set<LayerId>(layerIds);
      for (const id of removedSet) {
        dirtyVersions.delete(id);
        clearedTitleIds.delete(id);
      }

      const nextCatalog = prev.catalog
        .filter((item) => !removedSet.has(item.id))
        .map((item) => {
          if (item.includes === undefined || !item.includes.some((dep) => removedSet.has(dep))) {
            return item;
          }
          const filtered = item.includes.filter((dep) => !removedSet.has(dep));
          const { includes: _old, ...rest } = item;
          return normalizePromptLayer(filtered.length > 0 ? { ...rest, includes: filtered } : rest);
        });

      const activeWasRemoved =
        !prev.activeWork.isNew &&
        prev.activeWork.originalId !== undefined &&
        removedSet.has(prev.activeWork.originalId);

      if (activeWasRemoved) {
        clearedTitleIds.clear();
        const fallbackRoot =
          nextCatalog.find((layer) => isTopLevelProject(layer)) ??
          nextCatalog.find((layer) => layer.ownerProjectId === undefined);
        if (fallbackRoot !== undefined) {
          recompute({
            catalog: nextCatalog,
            activeWork: {
              isNew: false,
              originalId: fallbackRoot.id,
              draft: fallbackRoot,
              isDirty: dirtyVersions.has(fallbackRoot.id),
              hasCustomId: true,
            },
            focus: { kind: 'self' },
            savedRevision: prev.savedRevision + 1,
            gateRejection: undefined,
          });
          return;
        }
        recompute({
          catalog: nextCatalog,
          activeWork: createBlankWork(nextCatalog.map((l) => l.id)),
          focus: { kind: 'self' },
          savedRevision: prev.savedRevision + 1,
          gateRejection: undefined,
        });
        return;
      }

      let nextWork = prev.activeWork;
      if (prev.activeWork.isNew && prev.activeWork.draft.includes !== undefined) {
        const filtered = prev.activeWork.draft.includes.filter((id) => !removedSet.has(id));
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
        savedRevision: prev.savedRevision + 1,
        gateRejection: undefined,
      });
    },

    getDirtyLayersForSave(fallbackTitle = DEFAULT_UNTITLED_RPC_TITLE): DirtyLayersBatchPayload {
      const prev = store.getSnapshot();
      const catalogMap = new Map<LayerId, PromptLayerDef>();
      for (const layer of prev.catalog) {
        catalogMap.set(layer.id, layer);
      }

      const layers: PromptLayerDef[] = [];
      const versions = new Map<LayerId, number>();

      for (const [layerId, version] of dirtyVersions.entries()) {
        const raw = catalogMap.get(layerId);
        if (raw === undefined) {
          continue;
        }
        layers.push(sanitizeLayerForPersistence(raw, fallbackTitle));
        versions.set(layerId, version);
      }

      return { layers, versions };
    },

    markLayersSaved(
      savedLayers: readonly PromptLayerDef[],
      sentVersions: ReadonlyMap<LayerId, number>,
    ): void {
      const prev = store.getSnapshot();
      let nextCatalog = prev.catalog;
      const savedMap = new Map<LayerId, PromptLayerDef>();
      for (const layer of savedLayers) {
        savedMap.set(layer.id, normalizePromptLayer(layer));
      }

      for (const [layerId, sentVer] of sentVersions.entries()) {
        const currentVer = dirtyVersions.get(layerId);
        if (currentVer !== undefined && currentVer === sentVer) {
          dirtyVersions.delete(layerId);
          const serverLayer = savedMap.get(layerId);
          const inMemory = nextCatalog.find((item) => item.id === layerId);
          // Avoid snapping an actively cleared title input back to the server fallback title while typing.
          if (serverLayer !== undefined) {
            const keepClearedTitle =
              clearedTitleIds.has(layerId) ||
              (inMemory !== undefined && inMemory.title.trim().length === 0);
            const mergedLayer: PromptLayerDef = keepClearedTitle
              ? { ...serverLayer, title: inMemory?.title ?? '' }
              : serverLayer;
            nextCatalog = upsertLayerInCatalog(nextCatalog, mergedLayer);
          }
        }
      }

      recompute({
        catalog: nextCatalog,
        savedRevision: prev.savedRevision + 1,
        autoSaveStatus: dirtyVersions.size === 0 ? 'saved' : 'saving',
        autoSaveError: undefined,
      });
    },

    setAutoSaveStatus(status: AutoSaveStatus, error?: string): void {
      const prev = store.getSnapshot();
      if (prev.autoSaveStatus === status && prev.autoSaveError === error) {
        return;
      }
      recompute({
        autoSaveStatus: status,
        autoSaveError: error,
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

    selectLocalLayer(layerId: LayerId, tab?: StudioPrimitiveKey): void {
      const prev = store.getSnapshot();
      const target = prev.catalog.find((layer) => layer.id === layerId);
      if (target === undefined || !isProjectLocalLayer(target, prev.activeWork.draft.id)) {
        return;
      }
      recompute({
        focus: { kind: 'local-layer', layerId },
        ...(tab !== undefined ? { activePrimitiveTab: tab } : {}),
        gateRejection: undefined,
      });
    },

    selectBaseLayer(layerId: LayerId, tab?: StudioPrimitiveKey): void {
      const prev = store.getSnapshot();
      const target = prev.catalog.find((layer) => layer.id === layerId);
      if (target === undefined) {
        return;
      }
      if (isProjectLocalLayer(target, prev.activeWork.draft.id)) {
        this.selectLocalLayer(layerId, tab);
        return;
      }
      const existsInBase = prev.linearizedBaseLayers.some((layer) => layer.id === layerId);
      if (!existsInBase) {
        return;
      }
      recompute({
        focus: { kind: 'base', layerId },
        ...(tab !== undefined ? { activePrimitiveTab: tab } : {}),
        gateRejection: undefined,
      });
    },

    selectStackLayer(layerId: LayerId, tab?: StudioPrimitiveKey): void {
      const prev = store.getSnapshot();
      const target = prev.catalog.find((layer) => layer.id === layerId);
      if (target === undefined) {
        return;
      }
      if (isProjectLocalLayer(target, prev.activeWork.draft.id)) {
        this.selectLocalLayer(layerId, tab);
      } else {
        this.selectBaseLayer(layerId, tab);
      }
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
      mutateRootLayer((current) => ({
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
      mutateRootLayer((draft) => {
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
      mutateRootLayer((draft) => ({ ...draft, includes: current }));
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
      mutateRootLayer((draft) => ({ ...draft, includes: current }));
    },

    clearBaseLayers(): void {
      const prev = store.getSnapshot();
      if ((prev.activeWork.draft.includes?.length ?? 0) === 0) {
        return;
      }
      mutateRootLayer((draft) => {
        const { includes: _removed, ...rest } = draft;
        return rest;
      });
    },

    updateDraftMeta(patch: Readonly<DraftLayerMetaPatch>): void {
      const prev = store.getSnapshot();

      // Editing a Project-Local Layer in-place: update its title / version / summary / tags directly
      if (prev.focus.kind === 'local-layer' && prev.focusedLocalLayer !== undefined) {
        const local = prev.focusedLocalLayer.layer;
        const nextTitle = patch.title ?? local.title;
        if (patch.title !== undefined) {
          if (patch.title.trim().length === 0) {
            clearedTitleIds.add(local.id);
          } else {
            clearedTitleIds.delete(local.id);
          }
        }
        const nextSummary = Object.hasOwn(patch, 'summary') ? patch.summary : local.summary;
        const nextTags = Object.hasOwn(patch, 'tags') ? normalizeLayerTags(patch.tags) : local.tags;

        mutateFocusedEditableLayer((layer) => {
          const { tags: _prevTags, summary: _prevSummary, ...rest } = layer;
          return {
            ...rest,
            title: nextTitle,
            version: patch.version ?? layer.version,
            ...(nextSummary !== undefined ? { summary: nextSummary } : {}),
            ...(nextTags !== undefined ? { tags: nextTags } : {}),
          };
        });
        return;
      }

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
        const prefix = nextKind === 'vrecipe' ? 'project' : 'layer';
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

      const resolvedTargetId = work.isNew ? nextId : work.draft.id;
      if (work.isNew && nextId !== work.draft.id) {
        const hadCleared = clearedTitleIds.delete(work.draft.id);
        if (hadCleared && patch.title === undefined) {
          clearedTitleIds.add(resolvedTargetId);
        }
      }
      if (patch.title !== undefined) {
        if (patch.title.trim().length === 0) {
          clearedTitleIds.add(resolvedTargetId);
        } else {
          clearedTitleIds.delete(resolvedTargetId);
        }
      }

      mutateRootLayer(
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
      const normalizedBefore =
        patch.before === null
          ? null
          : patch.before !== undefined
            ? normalizeSectionAnchors(patch.before, cleanId)
            : undefined;
      const normalizedAfter =
        patch.after === null
          ? null
          : patch.after !== undefined
            ? normalizeSectionAnchors(patch.after, cleanId)
            : undefined;
      const normalizedPatch: LayerSectionPatch = {
        ...(patch.slot !== undefined ? { slot: patch.slot } : {}),
        ...(normalizedBefore !== undefined ? { before: normalizedBefore } : {}),
        ...(normalizedAfter !== undefined ? { after: normalizedAfter } : {}),
        ...(patch.order !== undefined ? { order: patch.order } : {}),
        ...(patch.title !== undefined && patch.title.trim().length > 0
          ? { title: patch.title.trim() }
          : {}),
        ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
        content: patch.content,
        ...(patch.actor !== undefined ? { actor: patch.actor } : {}),
      };
      mutateFocusedEditableLayer((draft) => ({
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
      mutateFocusedEditableLayer((draft) => ({
        ...draft,
        sections: {
          ...(draft.sections ?? {}),
          [cleanId]: null,
        },
      }));
    },

    removeDraftSectionKey(sectionId: string): void {
      mutateFocusedEditableLayer((draft) => {
        if (draft.sections === undefined || !Object.hasOwn(draft.sections, sectionId)) {
          return draft;
        }
        const nextSections: Record<string, LayerSectionPatch | null> = { ...draft.sections };
        delete nextSections[sectionId];
        const { sections: _removed, ...rest } = draft;
        return Object.keys(nextSections).length > 0 ? { ...rest, sections: nextSections } : rest;
      });
    },

    reorderDraftSection(sourceId: string, targetIndex: number): void {
      const prev = store.getSnapshot();
      const target = getFocusedEditableLayer(prev);
      const reordered = reorderRecordEntry(target?.sections, sourceId, targetIndex);
      if (reordered === null) {
        return;
      }
      mutateFocusedEditableLayer((draft) => ({
        ...draft,
        sections: reordered,
      }));
    },

    moveDraftSection(sectionId: string, direction: 'up' | 'down'): void {
      const prev = store.getSnapshot();
      const target = getFocusedEditableLayer(prev);
      const keys = Object.keys(target?.sections ?? {});
      const idx = keys.indexOf(sectionId);
      if (idx === -1) {
        return;
      }
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= keys.length) {
        return;
      }
      this.reorderDraftSection(sectionId, targetIdx);
    },

    suppressSection(sectionId: string): void {
      const prev = store.getSnapshot();
      const baseFolded =
        prev.focus.kind === 'local-layer'
          ? (prev.focusedLocalLayer?.inheritedFolded ?? EMPTY_FOLDED)
          : prev.inheritedFolded;
      const existsInInherited = baseFolded.sections.some((sec) => sec.id === sectionId);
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
      mutateFocusedEditableLayer((draft) => ({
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
      mutateFocusedEditableLayer((draft) => ({
        ...draft,
        triggers: {
          ...(draft.triggers ?? {}),
          [cleanId]: null,
        },
      }));
    },

    removeDraftTriggerKey(triggerId: string): void {
      mutateFocusedEditableLayer((draft) => {
        if (draft.triggers === undefined || !Object.hasOwn(draft.triggers, triggerId)) {
          return draft;
        }
        const nextTriggers: Record<string, LayerTriggerPatch | null> = { ...draft.triggers };
        delete nextTriggers[triggerId];
        const { triggers: _removed, ...rest } = draft;
        return Object.keys(nextTriggers).length > 0 ? { ...rest, triggers: nextTriggers } : rest;
      });
    },

    reorderDraftTrigger(sourceId: string, targetIndex: number): void {
      const prev = store.getSnapshot();
      const target = getFocusedEditableLayer(prev);
      const reordered = reorderRecordEntry(target?.triggers, sourceId, targetIndex);
      if (reordered === null) {
        return;
      }
      mutateFocusedEditableLayer((draft) => ({
        ...draft,
        triggers: reordered,
      }));
    },

    moveDraftTrigger(triggerId: string, direction: 'up' | 'down'): void {
      const prev = store.getSnapshot();
      const target = getFocusedEditableLayer(prev);
      const keys = Object.keys(target?.triggers ?? {});
      const idx = keys.indexOf(triggerId);
      if (idx === -1) {
        return;
      }
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= keys.length) {
        return;
      }
      this.reorderDraftTrigger(triggerId, targetIdx);
    },

    suppressTrigger(triggerId: string): void {
      const prev = store.getSnapshot();
      const baseFolded =
        prev.focus.kind === 'local-layer'
          ? (prev.focusedLocalLayer?.inheritedFolded ?? EMPTY_FOLDED)
          : prev.inheritedFolded;
      const existsInInherited = baseFolded.triggers.some((trig) => trig.id === triggerId);
      if (existsInInherited) {
        this.maskDraftTrigger(triggerId);
      } else {
        this.removeDraftTriggerKey(triggerId);
      }
    },

    restoreTrigger(triggerId: string): void {
      this.removeDraftTriggerKey(triggerId);
    },

    reorderMergedSection(sourceId: string, targetIndex: number): void {
      const prev = store.getSnapshot();
      const currentIds = prev.folded.sections.map((section) => section.id);
      const sourceIdx = currentIds.indexOf(sourceId);
      if (sourceIdx === -1 || currentIds.length <= 1) {
        return;
      }
      const clampedTarget = Math.max(0, Math.min(currentIds.length - 1, Math.trunc(targetIndex)));
      if (clampedTarget === sourceIdx) {
        return;
      }
      const nextIds = [...currentIds];
      const [moved] = nextIds.splice(sourceIdx, 1);
      if (moved === undefined) {
        return;
      }
      nextIds.splice(clampedTarget, 0, moved);
      mutateRootLayer((draft) => ({
        ...draft,
        sectionOrder: nextIds,
      }));
    },

    moveMergedSection(sectionId: string, direction: 'up' | 'down'): void {
      const prev = store.getSnapshot();
      const currentIds = prev.folded.sections.map((section) => section.id);
      const idx = currentIds.indexOf(sectionId);
      if (idx === -1) {
        return;
      }
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= currentIds.length) {
        return;
      }
      this.reorderMergedSection(sectionId, targetIdx);
    },

    resetRootSectionOrder(): void {
      const prev = store.getSnapshot();
      const inheritedHasOrder = prev.inheritedFolded.sectionOrder !== undefined;
      if (inheritedHasOrder) {
        if (prev.activeWork.draft.sectionOrder === null) {
          return;
        }
        mutateRootLayer((draft) => ({
          ...draft,
          sectionOrder: null,
        }));
        return;
      }
      if (prev.activeWork.draft.sectionOrder === undefined) {
        return;
      }
      mutateRootLayer((draft) => {
        const { sectionOrder: _removed, ...rest } = draft;
        return rest;
      });
    },

    upsertDraftStateField(fieldKey: string, schema: StateFieldSchema | null): void {
      const cleanKey = fieldKey.trim();
      if (cleanKey.length === 0) {
        return;
      }
      mutateFocusedEditableLayer((draft) => ({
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
      mutateFocusedEditableLayer((draft) => {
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
      mutateFocusedEditableLayer((draft) => {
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

    mountCapability(capId: string, initialValue: CapabilityConfigValue): void {
      const cleanId = capId.trim();
      if (cleanId.length === 0) {
        return;
      }
      mutateFocusedEditableLayer((draft) => ({
        ...draft,
        capabilities: {
          ...(draft.capabilities ?? {}),
          [cleanId]: initialValue,
        },
      }));
    },

    setDraftCapabilityConfig(capId: string, value: CapabilityConfigValue | null): void {
      const cleanId = capId.trim();
      if (cleanId.length === 0) {
        return;
      }
      mutateFocusedEditableLayer((draft) => ({
        ...draft,
        capabilities: {
          ...(draft.capabilities ?? {}),
          [cleanId]: value,
        },
      }));
    },

    maskDraftCapability(capId: string): void {
      const cleanId = capId.trim();
      if (cleanId.length === 0) {
        return;
      }
      mutateFocusedEditableLayer((draft) => ({
        ...draft,
        capabilities: {
          ...(draft.capabilities ?? {}),
          [cleanId]: null,
        },
      }));
    },

    removeDraftCapabilityKey(capId: string): void {
      mutateFocusedEditableLayer((draft) => {
        if (draft.capabilities === undefined || !Object.hasOwn(draft.capabilities, capId)) {
          return draft;
        }
        const nextCaps: Record<string, CapabilityConfigValue | null> = { ...draft.capabilities };
        delete nextCaps[capId];
        const { capabilities: _removed, ...rest } = draft;
        return Object.keys(nextCaps).length > 0 ? { ...rest, capabilities: nextCaps } : rest;
      });
    },

    promoteToRecipe(): void {
      mutateRootLayer((draft) => ({
        ...draft,
        kind: 'vrecipe',
      }));
    },

    upsertDraftScript(scriptId: string, script: Readonly<SandboxMechanicScriptDef>): void {
      const cleanId = scriptId.trim();
      if (cleanId.length === 0) {
        return;
      }
      const cleanDesc = script.description?.trim();
      mutateFocusedEditableLayer((draft) => ({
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
      mutateFocusedEditableLayer((draft) => ({
        ...draft,
        scripts: {
          ...(draft.scripts ?? {}),
          [cleanId]: null,
        },
      }));
    },

    removeDraftScriptKey(scriptId: string): void {
      mutateFocusedEditableLayer((draft) => {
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
      mutateFocusedEditableLayer((draft) => ({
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
      mutateFocusedEditableLayer((draft) => ({
        ...draft,
        tables: {
          ...(draft.tables ?? {}),
          [cleanKey]: null,
        },
      }));
    },

    removeDraftTableKey(tableKey: string): void {
      mutateFocusedEditableLayer((draft) => {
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
      mutateFocusedEditableLayer((draft) => {
        const { sandboxUi: _removed, ...rest } = draft;
        if (surface === undefined) {
          return rest;
        }
        return { ...rest, sandboxUi: surface };
      });
    },

    setDraftPermissions(permissions: SandboxPermissionsDef | null | undefined): void {
      mutateFocusedEditableLayer((draft) => {
        const { permissions: _removed, ...rest } = draft;
        if (permissions === undefined) {
          return rest;
        }
        return { ...rest, permissions };
      });
    },

    setDraftRemoteInput(layerId: LayerId, lock: RemoteLayerInputLock | undefined): void {
      mutateFocusedEditableLayer((draft) => {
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
      return computePreviewRpcPayload(prev.activeWork, prev.baseEntryIds, prev.dirtyLayerIds);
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
