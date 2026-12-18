import { useLocalization } from '@fluent/react';
import {
  assertNever,
  BUILTIN_CAPABILITY_IDS,
  type ExportBundleFormat,
  filterMediaAssetsForProject,
  isProjectLocalLayer,
  isTopLevelProject,
  type LayerId,
  type ParsedStudioElementMention,
  type PendingCodeTrustSummary,
  type ProjectMediaFilterScope,
  type PromptLayerDef,
  promptLayerDefSchema,
  readOpeningsCapability,
  type SandboxUiSurfaceDef,
  type SessionId,
  type WorkspaceEntryNode,
} from '@virtualism/shared';
import { FolderTree, Layers, ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ImageGenDialog } from '../entities/image-gen.ts';
import { invalidateWorkspaceAssetDataUriCache } from '../entities/sandbox-hud.ts';
import { createBundleImportApi, createBundleImportFlowStore } from '../features/bundle-import.ts';
import {
  createStudioAgentStore,
  isStudioAgentBusy,
  type StudioAgentComposerInject,
  StudioAgentPane,
  type StudioAgentStore,
  type StudioTurnGitCheckpoint,
} from '../features/studio-agent.ts';
import {
  createWorkspaceGitStore,
  WorkspaceGitDialog,
  type WorkspaceGitStore,
} from '../features/workspace-git.ts';
import { formatFluentMessage } from '../shared/i18n.ts';
import { Badge, Button, type CanvasNavigationIntent, cn, useTavernShell } from '../shared/ui.ts';
import {
  buildFolderTree,
  collectCatalogTags,
  type FolderTreeNode,
  type FolderTreeSummary,
  isFolderInSubtree,
  type LayerCatalogFilterCriteria,
  type LibraryFolderSelection,
  type LibraryKindFilter,
  matchesKindAndFolderAndTags,
  planFolderSubtreeRename,
  resolveLayerKind,
  type TagCountEntry,
  tryNormalizeFolderPath,
} from './prompt-lanes-board/model/folder-tags.ts';
import type { StudioPrimitiveKey } from './prompt-lanes-board/model/geometric-matrix.ts';
import {
  type AutoSaveStatus,
  createLayerAlgebraStore,
  deriveLayerSlugId,
  type LayerAlgebraWorkbenchStore,
  normalizePromptLayer,
} from './prompt-lanes-board/model/layer-algebra-store.ts';
import {
  buildSaveModulePlan,
  canExtractProjectSelf,
  countOwnModulePatchEntries,
  materializeFoldedToModule,
  type SaveModuleMetadata,
  type SaveModulePlan,
  type SaveModuleRequest,
  type SaveModuleTarget,
} from './prompt-lanes-board/model/save-module.ts';
import { buildLayerTitleMap } from './prompt-lanes-board/model/tree-diff.ts';
import {
  createWorkspaceFilesStore,
  type EngineeringWorkbenchNavMode,
  type OpenWorkspaceFileState,
  type StudioViewMode,
  type WorkspaceFilesSnapshot,
  type WorkspaceFilesStore,
} from './prompt-lanes-board/model/workspace-files-store.ts';
import {
  clearPersistedWorkspace,
  type PersistedIdeWorkspace,
  readPersistedWorkspace,
  WORKSPACE_STORAGE_KEY,
  writePersistedWorkspace,
} from './prompt-lanes-board/model/workspace-persistence.ts';
import { AgenticStudioView } from './prompt-lanes-board/ui/agentic-studio-view.tsx';
import { BaseLayerReadonlyView } from './prompt-lanes-board/ui/base-layer-readonly-view.tsx';
import { CompilePreviewDialog } from './prompt-lanes-board/ui/compile-preview-dialog.tsx';
import { CrossLayerOverridesBar } from './prompt-lanes-board/ui/cross-layer-overrides-bar.tsx';
import { DocPropertiesDrawer } from './prompt-lanes-board/ui/doc-properties-drawer.tsx';
import { FoldedPrimitivesView } from './prompt-lanes-board/ui/folded-primitives-view.tsx';
import { FrontendPreviewDialog } from './prompt-lanes-board/ui/frontend-preview-dialog.tsx';
import { LayerEditorView } from './prompt-lanes-board/ui/layer-editor-view.tsx';
import {
  LayerPickerDialog,
  type LayerPickerMode,
} from './prompt-lanes-board/ui/layer-picker-dialog.tsx';
import { SaveModuleDialog } from './prompt-lanes-board/ui/save-module-dialog.tsx';
import { StackWorkbenchPane } from './prompt-lanes-board/ui/stack-workbench-pane.tsx';
import { StudioBottomBar } from './prompt-lanes-board/ui/studio-bottom-bar.tsx';
import type {
  ExplorerCustomFoldersBySection,
  ExplorerSectionKind,
} from './prompt-lanes-board/ui/studio-explorer-pane.tsx';
import { StudioHeaderBar } from './prompt-lanes-board/ui/studio-header-bar.tsx';
import {
  WorkSaveDialog,
  type WorkSaveMode,
  type WorkSaveRequest,
} from './prompt-lanes-board/ui/work-save-dialog.tsx';
import {
  CreateProjectTemplateDialog,
  type SelectableProjectTemplate,
  WorkspaceCatalogPopover,
} from './prompt-lanes-board/ui/workspace-catalog-popover.tsx';
import {
  WorkspaceFileEditorPane,
  WorkspaceFileTreePane,
} from './prompt-lanes-board/ui/workspace-file-workbench.tsx';

export {
  buildCollapsibleStackTree,
  type CrossLayerOverrideItem,
  computeLayerOccupancy,
  countDistinctDescendantLayers,
  extractCrossLayerOverrides,
  type FourDotOccupancy,
  type GeometricOperator,
  type OverrideDiffSummary,
  resolveCapabilityPrimitiveTab,
  type StackTreeNode,
  type StudioPrimitiveKey,
  wouldCreateIncludeCycle,
} from './prompt-lanes-board/model/geometric-matrix.ts';
export {
  type ActiveLayerEditorState,
  type AutoSaveStatus,
  computeListDropTargetIndex,
  createLayerAlgebraStore,
  type DirtyLayersBatchPayload,
  type DraftLayerMetaPatch,
  deriveLayerSlugId,
  type ExternalLayerMutationsInput,
  estimateFoldedPrefixTokens,
  type FocusedLocalLayerContext,
  hasOwnLayerPatches,
  type LayerAlgebraWorkbenchState,
  type LayerAlgebraWorkbenchStore,
  type LayerFoldError,
  type ListDropEdge,
  normalizePromptLayer,
  type OpenLayerOptions,
  type StudioStackFocus,
  TIER0_DYNAMIC_MACRO_REGEX,
  type Tier0GateResult,
  type Tier0GateViolation,
  validateTier0Eligibility,
} from './prompt-lanes-board/model/layer-algebra-store.ts';
export {
  buildLayerTitleMap,
  type CapabilityDiffEntry,
  computeCapabilityDiffs,
  computeLineDiff,
  computeSectionDiffs,
  computeSingleLayerCapabilityDiffs,
  computeSingleLayerSectionDiffs,
  computeSingleLayerStateTreeDiff,
  computeSingleLayerTreeDiff,
  computeSingleLayerTriggerDiffs,
  computeStackTreeDiff,
  computeStateTreeDiff,
  computeTriggerDiffs,
  type NamedJsonPatchStep,
  resolveLayerDisplayTitle,
  type SectionDiffEntry,
  type TextDiffLine,
  type TreeDiffCounts,
  type TreeDiffNode,
  type TreeDiffResult,
  type TreeDiffStatus,
  type TriggerDiffEntry,
} from './prompt-lanes-board/model/tree-diff.ts';
export {
  buildFolderTree,
  buildSaveModulePlan,
  canExtractProjectSelf,
  clearPersistedWorkspace,
  collectCatalogTags,
  countOwnModulePatchEntries,
  createWorkspaceFilesStore,
  type EngineeringWorkbenchNavMode,
  type FolderTreeNode,
  type FolderTreeSummary,
  isFolderInSubtree,
  type LayerCatalogFilterCriteria,
  type LibraryFolderSelection,
  type LibraryKindFilter,
  matchesKindAndFolderAndTags,
  materializeFoldedToModule,
  type OpenWorkspaceFileState,
  type PersistedIdeWorkspace,
  planFolderSubtreeRename,
  readPersistedWorkspace,
  resolveLayerKind,
  type SaveModuleMetadata,
  type SaveModulePlan,
  type SaveModuleRequest,
  type SaveModuleTarget,
  type StudioViewMode,
  type TagCountEntry,
  tryNormalizeFolderPath,
  WORKSPACE_STORAGE_KEY,
  type WorkspaceFilesSnapshot,
  type WorkspaceFilesStore,
  writePersistedWorkspace,
};

const AUTO_SAVE_DEBOUNCE_MS = 300;

function hasCreatedProjectContentFiles(nodes: readonly WorkspaceEntryNode[]): boolean {
  let fileCount = 0;
  const walk = (entries: readonly WorkspaceEntryNode[]): boolean => {
    for (const entry of entries) {
      if (entry.kind === 'file') {
        fileCount += 1;
        if (fileCount > 1 || (entry.relPath !== 'project.yaml' && entry.relPath !== 'layer.yaml')) {
          return true;
        }
      } else if (walk(entry.children)) {
        return true;
      }
    }
    return false;
  };
  return walk(nodes);
}

function resolveSandboxUiSourceLayerId(layers: readonly PromptLayerDef[]): LayerId | undefined {
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    const candidate = layers[i];
    if (candidate !== undefined && candidate.sandboxUi !== undefined) {
      return candidate.sandboxUi === null ? undefined : candidate.id;
    }
  }
  return undefined;
}

function triggerBase64Download(fileName: string, mimeType: string, bytesBase64: string): void {
  if (typeof document === 'undefined' || typeof atob !== 'function') {
    return;
  }
  const binary = atob(bytesBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

export interface PromptLanesBoardWidgetProps {
  readonly layers: readonly PromptLayerDef[];
  readonly pendingCodeTrust?: readonly PendingCodeTrustSummary[];
  readonly loadingCatalog?: boolean;
  /** True once the initial server `layers/list` fetch has completed. */
  readonly catalogLoaded?: boolean;
  readonly navigationIntent?: CanvasNavigationIntent;
  readonly initialEntryStack?: readonly LayerId[];
  readonly initialRecipeId?: LayerId;
  readonly algebraStore?: LayerAlgebraWorkbenchStore;
  readonly onRefreshCatalog?: () => void;
  readonly onLayersPersisted?: (layers: readonly PromptLayerDef[]) => void;
  readonly onSavedLayer?: (layer: PromptLayerDef) => void;
  readonly onDeletedLayer?: (layerId: LayerId) => void;
  readonly onDeletedLayers?: (layerIds: readonly LayerId[]) => void;
  readonly onLaunchSession?: (sessionId: SessionId) => void;
}

export function PromptLanesBoardWidget({
  layers,
  pendingCodeTrust = [],
  loadingCatalog = false,
  catalogLoaded = !loadingCatalog,
  navigationIntent,
  initialEntryStack,
  initialRecipeId,
  algebraStore: externalAlgebraStore,
  onRefreshCatalog,
  onLayersPersisted,
  onSavedLayer,
  onDeletedLayer,
  onDeletedLayers,
  onLaunchSession,
}: PromptLanesBoardWidgetProps) {
  const { l10n } = useLocalization();
  const l10nRef = useRef(l10n);
  l10nRef.current = l10n;

  const { rpc, remote, setActiveSessionId, setActivePanel, openSettings } = useTavernShell();
  const store = useMemo(
    () => externalAlgebraStore ?? createLayerAlgebraStore(),
    [externalAlgebraStore],
  );
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  const onRefreshCatalogRef = useRef(onRefreshCatalog);
  onRefreshCatalogRef.current = onRefreshCatalog;
  const onLayersPersistedRef = useRef(onLayersPersisted);
  onLayersPersistedRef.current = onLayersPersisted;
  const onDeletedLayersRef = useRef(onDeletedLayers);
  onDeletedLayersRef.current = onDeletedLayers;

  const importStore = useMemo(
    () =>
      createBundleImportFlowStore({
        api: createBundleImportApi(rpc),
        onImported: () => {
          onRefreshCatalogRef.current?.();
        },
      }),
    [rpc],
  );

  const [initialPersisted] = useState<PersistedIdeWorkspace | undefined>(() =>
    readPersistedWorkspace(),
  );
  const [studioViewMode, setStudioViewMode] = useState<StudioViewMode>(() =>
    navigationIntent?.kind === 'create-blank-card' ||
    navigationIntent?.kind === 'open-template-picker'
      ? 'agentic'
      : (initialPersisted?.studioViewMode ?? 'agentic'),
  );
  const [engineeringNavMode, setEngineeringNavMode] = useState<EngineeringWorkbenchNavMode>(
    () => initialPersisted?.engineeringNavMode ?? 'layers',
  );
  const [agenticTreeCollapsed, setAgenticTreeCollapsed] = useState<boolean>(() =>
    navigationIntent?.kind === 'create-blank-card'
      ? true
      : (initialPersisted?.agenticTreeCollapsed ?? false),
  );
  const [composerFocusNonce, setComposerFocusNonce] = useState<number>(0);
  const onboardingCollapsedProjectIdRef = useRef<LayerId | null>(null);
  const [explorerOpen, setExplorerOpen] = useState<boolean>(false);
  const [catalogSection, setCatalogSection] = useState<ExplorerSectionKind | undefined>(undefined);
  const [catalogSectionNonce, setCatalogSectionNonce] = useState<number>(0);
  const [stackWorkbenchOpen, setStackWorkbenchOpen] = useState<boolean>(true);
  const [studioAgentOpen, setStudioAgentOpen] = useState<boolean>(
    () => initialPersisted?.studioAgentOpen ?? false,
  );
  const initialActiveRootId: LayerId | undefined =
    navigationIntent?.kind === 'create-blank-card'
      ? undefined
      : (initialRecipeId ??
        (navigationIntent?.kind === 'edit-recipe'
          ? navigationIntent.recipeId
          : navigationIntent?.kind === 'edit-layer'
            ? navigationIntent.layerId
            : undefined) ??
        initialPersisted?.activeRootId);
  const [studioAgentSessionsByRoot, setStudioAgentSessionsByRoot] = useState<
    Readonly<Record<string, SessionId>>
  >(() => initialPersisted?.studioAgentSessionsByRoot ?? {});
  const [studioAgentSessionId, setStudioAgentSessionId] = useState<SessionId | undefined>(() =>
    navigationIntent?.kind === 'create-blank-card'
      ? undefined
      : initialActiveRootId !== undefined
        ? (initialPersisted?.studioAgentSessionsByRoot?.[initialActiveRootId] ??
          initialPersisted?.studioAgentSessionId)
        : initialPersisted?.studioAgentSessionId,
  );
  const [customFoldersBySection, setCustomFoldersBySection] =
    useState<ExplorerCustomFoldersBySection>(() => ({
      projects: initialPersisted?.customProjectFolders ?? [],
      library: initialPersisted?.customLibraryFolders ?? [],
    }));
  const [pendingComposerInject, setPendingComposerInject] = useState<
    StudioAgentComposerInject | undefined
  >(undefined);
  const composerInjectNonceRef = useRef(0);
  const initialStudioSessionIdRef = useRef<SessionId | undefined>(studioAgentSessionId);
  const initialStudioSessionsByRootRef = useRef<Readonly<Record<string, SessionId>> | undefined>(
    initialPersisted?.studioAgentSessionsByRoot,
  );
  const initialWorkspaceFocusRef = useRef<
    Readonly<{ readonly activeProjectId?: LayerId; readonly focusedLayerId?: LayerId }> | undefined
  >(
    initialActiveRootId !== undefined
      ? { activeProjectId: initialActiveRootId, focusedLayerId: initialActiveRootId }
      : undefined,
  );

  const filesStoreRef = useRef<WorkspaceFilesStore | null>(null);
  const studioAgentControllerRef = useRef<StudioAgentStore | null>(null);
  const workspaceGitStoreRef = useRef<WorkspaceGitStore | null>(null);

  const filesStore = useMemo(
    () =>
      createWorkspaceFilesStore({
        rpc,
        onCompiledLayersChanged: (compiled) => {
          store.applyExternalLayerMutations({ mutatedLayers: compiled });
          onLayersPersistedRef.current?.(compiled);
        },
        onMediaChanged: () => {
          void studioAgentControllerRef.current?.refreshMediaAssets();
        },
        onDiskMutated: () => {
          void workspaceGitStoreRef.current?.refreshStatus();
        },
      }),
    [rpc, store],
  );
  filesStoreRef.current = filesStore;

  useEffect(
    () => () => {
      filesStore.dispose();
    },
    [filesStore],
  );

  const filesSnap = useSyncExternalStore(
    filesStore.subscribe,
    filesStore.getSnapshot,
    filesStore.getSnapshot,
  );

  const studioAgentController = useMemo(
    () =>
      createStudioAgentStore({
        rpc,
        remote,
        autoSelectProjectSession: true,
        ...(initialStudioSessionIdRef.current !== undefined
          ? { initialSessionId: initialStudioSessionIdRef.current }
          : {}),
        ...(initialStudioSessionsByRootRef.current !== undefined
          ? { initialSessionsByProject: initialStudioSessionsByRootRef.current }
          : {}),
        ...(initialWorkspaceFocusRef.current !== undefined
          ? { initialWorkspaceFocus: initialWorkspaceFocusRef.current }
          : {}),
        onLayersMutated: (mutated) => {
          store.applyExternalLayerMutations({ mutatedLayers: mutated });
          onLayersPersistedRef.current?.(mutated);
        },
        onLayersDeleted: (deletedIds) => {
          store.applyExternalLayerMutations({ deletedLayerIds: deletedIds });
          onDeletedLayersRef.current?.(deletedIds);
        },
        onWorkspaceMutated: (notice) => {
          if (notice.filePath !== undefined) {
            filesStoreRef.current?.recordTouchedFile(notice.filePath);
          }
          onRefreshCatalogRef.current?.();
          void studioAgentControllerRef.current?.refreshMediaAssets();
          if (notice.createdProjectId !== undefined) {
            const createdId = notice.createdProjectId;
            void (async () => {
              const listRes = await rpc.call('layers/list', {});
              if (listRes.ok) {
                store.loadCatalog(listRes.value.layers);
                store.openLayerForEditing(createdId);
                onLayersPersistedRef.current?.(listRes.value.layers);
              }
            })();
          } else {
            void filesStoreRef.current?.refreshTree();
          }
          void workspaceGitStoreRef.current?.refreshStatus();
        },
        onTurnSettled: () => {
          void workspaceGitStoreRef.current?.refreshStatus();
        },
        onSessionChange: (nextSessionId) => {
          setStudioAgentSessionId(nextSessionId);
        },
        onProjectSessionsChange: (byProject) => {
          setStudioAgentSessionsByRoot(byProject);
        },
      }),
    [rpc, remote, store],
  );
  studioAgentControllerRef.current = studioAgentController;

  useEffect(
    () => () => {
      studioAgentController.dispose();
    },
    [studioAgentController],
  );

  const studioAgentSnapshot = useSyncExternalStore(
    studioAgentController.subscribe,
    studioAgentController.getSnapshot,
    studioAgentController.getSnapshot,
  );
  const studioAgentBusy = isStudioAgentBusy(studioAgentSnapshot);

  useEffect(() => {
    const controller = new AbortController();
    void studioAgentController.refreshMediaAssets(controller.signal);
    return () => {
      controller.abort();
    };
  }, [studioAgentController]);

  const hasHydratedWorkspace = catalogLoaded || !state.activeWork.isNew || layers.length > 0;
  const studioActiveProjectId: LayerId | undefined = hasHydratedWorkspace
    ? state.activeWork.draft.id.length > 0
      ? state.activeWork.draft.id
      : undefined
    : initialWorkspaceFocusRef.current?.activeProjectId;
  const studioFocusedLayerId =
    state.focus.kind === 'local-layer'
      ? state.focus.layerId
      : state.focus.kind === 'base'
        ? state.focus.layerId
        : studioActiveProjectId;

  useEffect(() => {
    if (!hasHydratedWorkspace) {
      return undefined;
    }
    void studioAgentController.syncWorkspaceContext({
      ...(studioActiveProjectId !== undefined ? { activeProjectId: studioActiveProjectId } : {}),
      ...(studioFocusedLayerId !== undefined ? { focusedLayerId: studioFocusedLayerId } : {}),
    });
    return undefined;
  }, [hasHydratedWorkspace, studioAgentController, studioActiveProjectId, studioFocusedLayerId]);

  useEffect(() => {
    if (!hasHydratedWorkspace || (!studioAgentOpen && studioViewMode !== 'agentic')) {
      return undefined;
    }
    const controller = new AbortController();
    void studioAgentController.bootstrap(controller.signal);
    return () => {
      controller.abort();
    };
  }, [hasHydratedWorkspace, studioAgentOpen, studioViewMode, studioAgentController]);

  const activeDraftIsProject = isTopLevelProject(state.activeWork.draft);
  const activeUnitScope = activeDraftIsProject ? 'project' : 'module';
  const activeUnitOwnerId =
    hasHydratedWorkspace && !state.activeWork.isNew && state.activeWork.draft.id.length > 0
      ? state.activeWork.draft.id
      : undefined;

  useEffect(() => {
    const controller = new AbortController();
    if (activeUnitOwnerId === undefined) {
      void filesStore.syncTargetUnit(null, controller.signal);
    } else {
      void filesStore.syncTargetUnit(
        {
          scope: activeUnitScope,
          ownerId: activeUnitOwnerId,
        },
        controller.signal,
      );
    }
    return () => {
      controller.abort();
    };
  }, [filesStore, activeUnitScope, activeUnitOwnerId]);

  useEffect(() => {
    if (activeUnitOwnerId === undefined) {
      return undefined;
    }
    const controller = new AbortController();
    const timer = setInterval(() => {
      void filesStore.pollRevisionOnce(controller.signal);
    }, 3000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [filesStore, activeUnitOwnerId]);

  useEffect(() => {
    const trackedProjectId = onboardingCollapsedProjectIdRef.current;
    if (trackedProjectId === null) {
      return;
    }
    if (activeUnitOwnerId !== undefined && activeUnitOwnerId !== trackedProjectId) {
      onboardingCollapsedProjectIdRef.current = null;
      return;
    }
    const unitSnapshot = filesSnap.unitSnapshot;
    if (unitSnapshot === null || unitSnapshot.ownerId !== trackedProjectId) {
      return;
    }
    if (hasCreatedProjectContentFiles(unitSnapshot.tree)) {
      onboardingCollapsedProjectIdRef.current = null;
      setAgenticTreeCollapsed(false);
    }
  }, [filesSnap.unitSnapshot, activeUnitOwnerId]);

  const handleToggleAgenticTreeCollapsed = useCallback((): void => {
    onboardingCollapsedProjectIdRef.current = null;
    setAgenticTreeCollapsed((prev) => !prev);
  }, []);

  const activeProjectMediaScope = useMemo<ProjectMediaFilterScope>(() => {
    if (studioActiveProjectId === undefined) {
      return {};
    }
    const activeStackLayerIds = new Set<LayerId>([studioActiveProjectId]);
    for (const layerId of state.folded.layerOrder) {
      activeStackLayerIds.add(layerId);
    }
    const activeStackLayers: PromptLayerDef[] = [state.activeWork.draft];
    const seenLayerIds = new Set<LayerId>([state.activeWork.draft.id]);
    for (const layer of state.effectiveLayers) {
      if (!seenLayerIds.has(layer.id)) {
        seenLayerIds.add(layer.id);
        activeStackLayers.push(layer);
      }
    }
    for (const layer of state.catalog) {
      if (layer.ownerProjectId === studioActiveProjectId) {
        activeStackLayerIds.add(layer.id);
        if (!seenLayerIds.has(layer.id)) {
          seenLayerIds.add(layer.id);
          activeStackLayers.push(layer);
        }
      }
    }
    return {
      activeRootId: studioActiveProjectId,
      activeStackLayerIds,
      activeStackLayers,
    };
  }, [
    studioActiveProjectId,
    state.folded.layerOrder,
    state.catalog,
    state.activeWork.draft,
    state.effectiveLayers,
  ]);

  const projectMediaAssets = useMemo(
    () => filterMediaAssetsForProject(studioAgentSnapshot.mediaAssets, activeProjectMediaScope),
    [studioAgentSnapshot.mediaAssets, activeProjectMediaScope],
  );
  const [docPropsOpen, setDocPropsOpen] = useState(false);
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false);
  const [templateTargetFolder, setTemplateTargetFolder] = useState<string | undefined>(undefined);
  const [treeImageGenOpen, setTreeImageGenOpen] = useState(false);
  const [layerPickerMode, setLayerPickerMode] = useState<LayerPickerMode | null>(null);
  const [compilePreviewOpen, setCompilePreviewOpen] = useState(false);
  const [gitDialogOpen, setGitDialogOpen] = useState(false);
  const [frontendPreviewOverride, setFrontendPreviewOverride] =
    useState<SandboxUiSurfaceDef | null>(null);
  const [frontendPreviewOpen, setFrontendPreviewOpen] = useState(false);
  const [workSaveMode, setWorkSaveMode] = useState<WorkSaveMode | null>(null);
  const [saveModuleTarget, setSaveModuleTarget] = useState<SaveModuleTarget | null>(null);
  const [saveModuleError, setSaveModuleError] = useState<string | null>(null);
  const [savingWork, setSavingWork] = useState(false);
  const [creatingItem, setCreatingItem] = useState(false);
  const [saveDialogError, setSaveDialogError] = useState<string | null>(null);
  const [deletingLayerId, setDeletingLayerId] = useState<LayerId | null>(null);
  const [launchingSession, setLaunchingSession] = useState(false);
  const [selectedOpeningId, setSelectedOpeningId] = useState<string>('');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const hydratedRef = useRef(false);
  const starterAttemptedRef = useRef(false);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightSaveRef = useRef<Promise<boolean> | null>(null);

  const flushAutoSave = useCallback(async (): Promise<boolean> => {
    if (autoSaveTimerRef.current !== null) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }

    if (inFlightSaveRef.current !== null) {
      const previousOk = await inFlightSaveRef.current;
      if (!previousOk) {
        return false;
      }
    }

    const fallbackTitle = formatFluentMessage(l10nRef.current, 'lanes-studio-untitled-layer');
    const batch = store.getDirtyLayersForSave(fallbackTitle);
    if (batch.layers.length === 0) {
      return true;
    }

    store.setAutoSaveStatus('saving');
    const runBatch = (async (): Promise<boolean> => {
      const res = await rpc.call('layers/saveBatch', { layers: [...batch.layers] });
      if (!res.ok) {
        store.setAutoSaveStatus('error', res.error.message);
        return false;
      }
      store.markLayersSaved(res.value.layers, batch.versions);
      onLayersPersistedRef.current?.(res.value.layers);

      // Flush any trailing edits that arrived while the first batch was in flight.
      const trailing = store.getDirtyLayersForSave(fallbackTitle);
      if (trailing.layers.length > 0) {
        const nextRes = await rpc.call('layers/saveBatch', { layers: [...trailing.layers] });
        if (!nextRes.ok) {
          store.setAutoSaveStatus('error', nextRes.error.message);
          return false;
        }
        store.markLayersSaved(nextRes.value.layers, trailing.versions);
        onLayersPersistedRef.current?.(nextRes.value.layers);
      }
      void filesStoreRef.current?.refreshTree();
      void workspaceGitStoreRef.current?.refreshStatus();
      return true;
    })();

    inFlightSaveRef.current = runBatch;
    try {
      return await runBatch;
    } finally {
      if (inFlightSaveRef.current === runBatch) {
        inFlightSaveRef.current = null;
      }
    }
  }, [rpc, store]);

  const flushAutoSaveRef = useRef(flushAutoSave);
  flushAutoSaveRef.current = flushAutoSave;

  const handleBeforeDiskFileMutation = useCallback(async (): Promise<void> => {
    await flushAutoSaveRef.current();
  }, []);

  const workspaceGitStore = useMemo(
    () =>
      createWorkspaceGitStore({
        rpc,
        beforeGitMutation: async () => {
          await flushAutoSaveRef.current();
          await filesStoreRef.current?.flushOpenFileSave();
        },
        onWorkspaceFilesRestored: ({ snapshot }) => {
          invalidateWorkspaceAssetDataUriCache();
          if (snapshot.compiledLayers.length > 0) {
            store.applyExternalLayerMutations({ mutatedLayers: snapshot.compiledLayers });
            onLayersPersistedRef.current?.(snapshot.compiledLayers);
          }
          void (async () => {
            await filesStoreRef.current?.reconcileRestoredSnapshot(snapshot);
            await filesStoreRef.current?.refreshTree();
          })();
          onRefreshCatalogRef.current?.();
          void studioAgentControllerRef.current?.refreshMediaAssets();
          setStatusNotice(formatFluentMessage(l10nRef.current, 'lanes-studio-git-restored-notice'));
        },
      }),
    [rpc, store],
  );
  workspaceGitStoreRef.current = workspaceGitStore;

  useEffect(
    () => () => {
      workspaceGitStore.dispose();
    },
    [workspaceGitStore],
  );

  const gitSnap = useSyncExternalStore(
    workspaceGitStore.subscribe,
    workspaceGitStore.getSnapshot,
    workspaceGitStore.getSnapshot,
  );

  useEffect(() => {
    const controller = new AbortController();
    if (activeUnitOwnerId === undefined) {
      void workspaceGitStore.syncTargetUnit(null, controller.signal);
    } else {
      void workspaceGitStore.syncTargetUnit(
        {
          scope: activeUnitScope,
          ownerId: activeUnitOwnerId,
        },
        controller.signal,
      );
    }
    return () => {
      controller.abort();
    };
  }, [workspaceGitStore, activeUnitScope, activeUnitOwnerId]);

  const activeStudioSessionId = studioAgentSnapshot.activeSessionId;
  const turnGitCheckpoints = useMemo<ReadonlyMap<number, StudioTurnGitCheckpoint>>(() => {
    const map = new Map<number, StudioTurnGitCheckpoint>();
    if (gitSnap.status?.kind !== 'ready' || activeStudioSessionId === undefined) {
      return map;
    }
    for (const commit of gitSnap.status.recentCommits) {
      if (
        commit.snapshotKind === 'ai-turn' &&
        commit.studioSessionId === activeStudioSessionId &&
        commit.studioTurn !== undefined &&
        !map.has(commit.studioTurn)
      ) {
        map.set(commit.studioTurn, {
          commitSha: commit.sha,
          shortSha: commit.shortSha,
          ...(commit.preTurnBaseSha !== undefined ? { preTurnBaseSha: commit.preTurnBaseSha } : {}),
        });
      }
    }
    return map;
  }, [gitSnap.status, activeStudioSessionId]);

  const handleUndoTurnGitCheckpoint = useCallback(
    (_turn: number, preTurnBaseSha: string): void => {
      void workspaceGitStore.restoreToCommit(preTurnBaseSha);
    },
    [workspaceGitStore],
  );

  // Debounced 300ms real-time auto-save trigger whenever any persisted layer is dirtied
  useEffect(() => {
    if (state.dirtyLayerIds.length === 0) {
      return undefined;
    }
    if (autoSaveTimerRef.current !== null) {
      clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      void flushAutoSaveRef.current();
    }, AUTO_SAVE_DEBOUNCE_MS);

    return () => {
      if (autoSaveTimerRef.current !== null) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [state.dirtyRevision, state.dirtyLayerIds.length]);

  // Flush pending edits on unmount & handle Ctrl/⌘ + S immediate flush
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void flushAutoSaveRef.current();
        void filesStoreRef.current?.flushOpenFileSave();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (autoSaveTimerRef.current !== null) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      if (store.getSnapshot().dirtyLayerIds.length > 0) {
        void flushAutoSaveRef.current();
      }
    };
  }, [store]);

  const handleCatalogOpenChange = useCallback((nextOpen: boolean): void => {
    setExplorerOpen(nextOpen);
    if (!nextOpen) {
      setCatalogSection(undefined);
    }
  }, []);

  const openCatalogPopover = useCallback((section?: ExplorerSectionKind): void => {
    setCatalogSection(section);
    if (section !== undefined) {
      setCatalogSectionNonce((prev) => prev + 1);
    }
    setExplorerOpen(true);
  }, []);

  const createAndPersistRootLayer = useCallback(
    async (
      kind: 'vrecipe' | 'vlayer',
      folder?: string,
      customTitle?: string,
    ): Promise<PromptLayerDef | null> => {
      setActionError(null);
      setStatusNotice(null);
      setCreatingItem(true);
      try {
        const flushed = await flushAutoSaveRef.current();
        if (!flushed) {
          return null;
        }
        const trimmedCustom = customTitle?.trim() ?? '';
        const defaultTitle =
          trimmedCustom.length > 0
            ? trimmedCustom
            : formatFluentMessage(
                l10nRef.current,
                kind === 'vrecipe'
                  ? 'lanes-studio-default-project-title'
                  : 'lanes-studio-default-library-title',
              );
        const existingIds = store.getSnapshot().catalog.map((l) => l.id);
        const newId = deriveLayerSlugId(
          defaultTitle,
          kind === 'vrecipe' ? 'project' : 'layer',
          existingIds,
        );
        const candidate: PromptLayerDef = normalizePromptLayer({
          id: newId,
          version: '1.0.0',
          title: defaultTitle,
          kind,
          ...(folder !== undefined && folder.trim().length > 0 ? { folder } : {}),
        });
        const res = await rpc.call('layers/save', { layer: candidate });
        if (!res.ok) {
          setActionError(res.error.message);
          return null;
        }
        store.applyCreatedRootLayer(res.value.layer);
        onLayersPersistedRef.current?.([res.value.layer]);
        onSavedLayer?.(res.value.layer);
        return res.value.layer;
      } finally {
        setCreatingItem(false);
      }
    },
    [rpc, store, onSavedLayer],
  );

  const createAndPersistRootLayerRef = useRef(createAndPersistRootLayer);
  createAndPersistRootLayerRef.current = createAndPersistRootLayer;

  const createOnboardingBlankCard = useCallback(async (): Promise<void> => {
    setActionError(null);
    setStatusNotice(null);
    setCreatingItem(true);
    try {
      const [flushed, fileFlushed] = await Promise.all([
        flushAutoSaveRef.current(),
        filesStore.flushOpenFileSave(),
      ]);
      if (!flushed || !fileFlushed) {
        return;
      }
      const defaultTitle = formatFluentMessage(
        l10nRef.current,
        'lanes-onboarding-blank-card-default-name',
      );
      const res = await rpc.call('workspace/createUnit', {
        scope: 'project',
        title: defaultTitle,
        template: 'blank',
      });
      if (!res.ok) {
        if (res.error.code === 'UNKNOWN') {
          const fallback = await createAndPersistRootLayerRef.current(
            'vrecipe',
            undefined,
            defaultTitle,
          );
          if (fallback !== null) {
            onboardingCollapsedProjectIdRef.current = fallback.id;
            studioAgentController.startNewConversation();
            setComposerFocusNonce((prev) => prev + 1);
          }
          return;
        }
        setActionError(res.error.message);
        return;
      }
      const createdLayer = res.value.layer;
      onboardingCollapsedProjectIdRef.current = createdLayer.id;
      store.applyCreatedRootLayer(createdLayer);
      onLayersPersistedRef.current?.([createdLayer]);
      onSavedLayer?.(createdLayer);
      studioAgentController.startNewConversation();
      setComposerFocusNonce((prev) => prev + 1);
      void studioAgentController.refreshMediaAssets();
    } finally {
      setCreatingItem(false);
    }
  }, [rpc, store, filesStore, studioAgentController, onSavedLayer]);

  const createOnboardingBlankCardRef = useRef(createOnboardingBlankCard);
  createOnboardingBlankCardRef.current = createOnboardingBlankCard;

  const handleConfirmCreateTemplateProject = useCallback(
    async (input: {
      readonly title: string;
      readonly template: SelectableProjectTemplate;
      readonly folder?: string;
    }): Promise<void> => {
      setActionError(null);
      setStatusNotice(null);
      setCreatingItem(true);
      try {
        const [flushed, fileFlushed] = await Promise.all([
          flushAutoSaveRef.current(),
          filesStore.flushOpenFileSave(),
        ]);
        if (!flushed || !fileFlushed) {
          return;
        }
        const normalizedFolder = tryNormalizeFolderPath(input.folder);
        const res = await rpc.call('workspace/createUnit', {
          scope: 'project',
          title: input.title,
          template: input.template,
          ...(normalizedFolder !== undefined ? { folder: normalizedFolder } : {}),
        });
        if (!res.ok) {
          if (res.error.code === 'UNKNOWN') {
            const fallback = await createAndPersistRootLayerRef.current(
              'vrecipe',
              normalizedFolder,
              input.title,
            );
            if (fallback !== null) {
              setTemplateDialogOpen(false);
            }
            return;
          }
          setActionError(res.error.message);
          return;
        }
        store.applyCreatedRootLayer(res.value.layer);
        onLayersPersistedRef.current?.([res.value.layer]);
        onSavedLayer?.(res.value.layer);
        void filesStore.refreshTree();
        void studioAgentController.refreshMediaAssets();
        setTemplateDialogOpen(false);
      } finally {
        setCreatingItem(false);
      }
    },
    [rpc, store, filesStore, studioAgentController, onSavedLayer],
  );

  const appliedIntentKeyRef = useRef<string>('');
  const intentKey =
    navigationIntent !== undefined
      ? `intent:${navigationIntent.seq}:${navigationIntent.kind}`
      : initialRecipeId !== undefined
        ? `recipe:${initialRecipeId}`
        : initialEntryStack !== undefined
          ? `stack:${initialEntryStack.join(',')}`
          : '';

  // Hydrate catalog + restore persisted workspace (or auto-create a starter Project if empty)
  useEffect(() => {
    store.loadCatalog(layers);

    if (intentKey.length > 0 && appliedIntentKeyRef.current !== intentKey) {
      if (navigationIntent !== undefined) {
        switch (navigationIntent.kind) {
          case 'create-layer':
            store.startCreateNewLayer({ kind: 'vrecipe' });
            appliedIntentKeyRef.current = intentKey;
            hydratedRef.current = true;
            return;
          case 'create-blank-card':
            appliedIntentKeyRef.current = intentKey;
            hydratedRef.current = true;
            setStudioViewMode('agentic');
            setAgenticTreeCollapsed(true);
            setPendingComposerInject(undefined);
            studioAgentController.startNewConversation();
            setComposerFocusNonce((prev) => prev + 1);
            void createOnboardingBlankCardRef.current();
            return;
          case 'open-template-picker':
            appliedIntentKeyRef.current = intentKey;
            hydratedRef.current = true;
            setStudioViewMode('agentic');
            setTemplateTargetFolder(undefined);
            setTemplateDialogOpen(true);
            return;
          case 'edit-layer':
            if (layers.length > 0 && store.openLayerForEditing(navigationIntent.layerId)) {
              appliedIntentKeyRef.current = intentKey;
              hydratedRef.current = true;
            }
            return;
          case 'push-to-stack':
            if (layers.some((l) => l.id === navigationIntent.layerId)) {
              store.pushToWorkBaseStack(navigationIntent.layerId);
              appliedIntentKeyRef.current = intentKey;
              hydratedRef.current = true;
            }
            return;
          case 'set-stack':
            if (layers.length > 0 || navigationIntent.layerIds.length === 0) {
              store.openWorkWithBaseStack(navigationIntent.layerIds);
              appliedIntentKeyRef.current = intentKey;
              hydratedRef.current = true;
            }
            return;
          case 'edit-recipe':
            if (layers.length > 0 && store.openLayerForEditing(navigationIntent.recipeId)) {
              appliedIntentKeyRef.current = intentKey;
              hydratedRef.current = true;
            }
            return;
          default:
            assertNever(navigationIntent);
        }
      }

      if (layers.length === 0) {
        return;
      }

      if (initialRecipeId !== undefined) {
        if (store.openLayerForEditing(initialRecipeId)) {
          appliedIntentKeyRef.current = intentKey;
          hydratedRef.current = true;
        }
        return;
      }

      if (initialEntryStack !== undefined) {
        store.openWorkWithBaseStack(initialEntryStack);
        appliedIntentKeyRef.current = intentKey;
        hydratedRef.current = true;
        return;
      }
    }

    if (!catalogLoaded || hydratedRef.current) {
      return;
    }

    hydratedRef.current = true;
    const persisted = readPersistedWorkspace();
    if (
      persisted?.activeRootId !== undefined &&
      layers.some((layer) => layer.id === persisted.activeRootId)
    ) {
      store.openLayerForEditing(persisted.activeRootId, {
        ...(persisted.focus !== undefined ? { focus: persisted.focus } : {}),
        ...(persisted.activeTab !== undefined ? { tab: persisted.activeTab } : {}),
      });
      return;
    }

    const defaultRoot =
      layers.find((layer) => isTopLevelProject(layer)) ??
      layers.find((layer) => layer.ownerProjectId === undefined) ??
      layers[0];
    if (defaultRoot !== undefined) {
      store.openLayerForEditing(defaultRoot.id);
      return;
    }

    if (!starterAttemptedRef.current) {
      starterAttemptedRef.current = true;
      void createAndPersistRootLayerRef.current('vrecipe');
    }
  }, [
    layers,
    catalogLoaded,
    navigationIntent,
    initialEntryStack,
    initialRecipeId,
    intentKey,
    store,
    studioAgentController,
  ]);

  // Persist workspace selection to localStorage so browser F5 refresh restores active work/focus,
  // while intentionally omitting explorer/stack closed flags so Studio always opens both panes by default.
  useEffect(() => {
    if (!hydratedRef.current) {
      return;
    }
    writePersistedWorkspace({
      ...(!state.activeWork.isNew ? { activeRootId: state.activeWork.draft.id } : {}),
      focus: state.focus,
      activeTab: state.activePrimitiveTab,
      studioViewMode,
      engineeringNavMode,
      agenticTreeCollapsed,
      studioAgentOpen,
      ...(studioAgentSessionId !== undefined ? { studioAgentSessionId } : {}),
      ...(Object.keys(studioAgentSessionsByRoot).length > 0 ? { studioAgentSessionsByRoot } : {}),
      ...(customFoldersBySection.projects.length > 0
        ? { customProjectFolders: customFoldersBySection.projects }
        : {}),
      ...(customFoldersBySection.library.length > 0
        ? { customLibraryFolders: customFoldersBySection.library }
        : {}),
    });
  }, [
    state.activeWork.isNew,
    state.activeWork.draft.id,
    state.focus,
    state.activePrimitiveTab,
    studioViewMode,
    engineeringNavMode,
    agenticTreeCollapsed,
    studioAgentOpen,
    studioAgentSessionId,
    studioAgentSessionsByRoot,
    customFoldersBySection,
  ]);

  // Live host compilation preview via `layers/previewStack`
  const previewPayload = store.getPreviewRpcPayload();
  const previewSignature = `${state.savedRevision}:${JSON.stringify(previewPayload)}`;
  const latestPreviewPayloadRef = useRef(previewPayload);
  latestPreviewPayloadRef.current = previewPayload;

  useEffect(() => {
    const payload = latestPreviewPayloadRef.current;
    if (payload.entryLayerIds.length === 0 && payload.draftTopLayer === undefined) {
      store.applyHostPreview(0, '');
      return;
    }
    const controller = new AbortController();
    void (async () => {
      const res = await rpc.call('layers/previewStack', payload, controller.signal);
      if (!controller.signal.aborted && res.ok) {
        store.applyHostPreview(res.value.estimatedPrefixTokens, res.value.compiledTier0);
      }
    })();

    return () => {
      controller.abort();
    };
  }, [previewSignature, rpc, store]);

  const untitledLayerLabel = formatFluentMessage(l10n, 'lanes-studio-untitled-layer');
  const activeWorkDisplayTitle = state.activeWork.draft.title.trim() || untitledLayerLabel;
  const isProjectRoot = !state.activeWork.isNew && isTopLevelProject(state.activeWork.draft);

  const layerTitles = useMemo(
    () =>
      buildLayerTitleMap(state.catalog, {
        extraLayers: [{ ...state.activeWork.draft, title: activeWorkDisplayTitle }],
      }),
    [state.catalog, state.activeWork.draft, activeWorkDisplayTitle],
  );

  const runAfterAutoSaveFlush = (action: () => void): void => {
    const openFile = filesStore.getSnapshot().openFile;
    const fileDirty = openFile.kind === 'text' && openFile.dirty;
    if (store.getSnapshot().dirtyLayerIds.length === 0 && !fileDirty) {
      action();
      return;
    }
    void Promise.all([flushAutoSave(), filesStore.flushOpenFileSave()]).then(() => {
      action();
    });
  };

  const handleOpenLayer = (layerId: LayerId): void => {
    setStatusNotice(null);
    setActionError(null);
    runAfterAutoSaveFlush(() => {
      store.openLayerForEditing(layerId);
    });
  };

  const handleOpenFullFrontendPreview = useCallback((surface: SandboxUiSurfaceDef): void => {
    setFrontendPreviewOverride(surface);
    setFrontendPreviewOpen(true);
  }, []);

  const handleInjectStudioPrompt = useCallback(
    (text: string, mode: 'replace' | 'append-mention' = 'append-mention'): void => {
      const trimmed = text.trim();
      if (trimmed.length === 0) {
        return;
      }
      if (studioViewMode === 'engineering') {
        setStudioAgentOpen(true);
      }
      composerInjectNonceRef.current += 1;
      setPendingComposerInject({
        nonce: composerInjectNonceRef.current,
        text: trimmed,
        mode,
      });
    },
    [studioViewMode],
  );

  const handleReferenceInAiChat = useCallback(
    (mention: string): void => {
      handleInjectStudioPrompt(mention, 'append-mention');
    },
    [handleInjectStudioPrompt],
  );

  const handleOpenFileInIde = useCallback(
    (filePath: string): void => {
      setStudioViewMode('engineering');
      setEngineeringNavMode('files');
      setStackWorkbenchOpen(true);
      void filesStore.openFile(filePath);
    },
    [filesStore],
  );

  const handleJumpToEditSandboxUi = useCallback((): void => {
    const snap = store.getSnapshot();
    let winningLayer: PromptLayerDef | undefined;
    for (let i = snap.effectiveLayers.length - 1; i >= 0; i -= 1) {
      const candidate = snap.effectiveLayers[i];
      if (candidate !== undefined && candidate.sandboxUi !== undefined) {
        winningLayer = candidate.sandboxUi === null ? undefined : candidate;
        break;
      }
    }
    if (winningLayer !== undefined && isProjectLocalLayer(winningLayer, snap.activeWork.draft.id)) {
      store.selectLocalLayer(winningLayer.id, 'scripts');
      return;
    }
    store.selectSelfLayer('scripts');
  }, [store]);

  const handleStudioPreviewFrontend = useCallback(
    (layerId: LayerId): void => {
      const opened = store.openLayerForEditing(layerId, 'scripts');
      if (!opened && layerId === store.getSnapshot().activeWork.draft.id) {
        store.setActivePrimitiveTab('scripts');
      }
      const snap = store.getSnapshot();
      const targetLayer = snap.catalog.find((item) => item.id === layerId);
      const explicitSurface =
        targetLayer?.sandboxUi !== undefined && targetLayer.sandboxUi !== null
          ? targetLayer.sandboxUi
          : undefined;
      if (snap.folded.sandboxUi !== undefined) {
        setFrontendPreviewOverride(null);
        setFrontendPreviewOpen(true);
      } else if (explicitSurface !== undefined) {
        setFrontendPreviewOverride(explicitSurface);
        setFrontendPreviewOpen(true);
      }
    },
    [store],
  );

  const handleNavigateToMention = useCallback(
    (mention: ParsedStudioElementMention): void => {
      const navigateToPrimitiveTab = (tab: StudioPrimitiveKey, layerId?: LayerId): void => {
        if (layerId !== undefined) {
          const opened = store.openLayerForEditing(layerId, tab);
          if (opened) {
            return;
          }
        }
        store.setActivePrimitiveTab(tab);
      };

      switch (mention.kind) {
        case 'project':
        case 'layer':
          store.openLayerForEditing(mention.layerId);
          return;
        case 'ui':
          handleStudioPreviewFrontend(mention.layerId);
          return;
        case 'section':
          navigateToPrimitiveTab('sections', mention.layerId);
          return;
        case 'trigger':
          navigateToPrimitiveTab('triggers', mention.layerId);
          return;
        case 'state':
        case 'table':
          navigateToPrimitiveTab('state', mention.layerId);
          return;
        case 'script':
          navigateToPrimitiveTab('scripts', mention.layerId);
          return;
        case 'actor':
        case 'opening':
          navigateToPrimitiveTab('capabilities', mention.layerId);
          return;
        case 'image-model':
          if (
            Object.hasOwn(store.getSnapshot().folded.capabilities, BUILTIN_CAPABILITY_IDS.imageGen)
          ) {
            navigateToPrimitiveTab('capabilities');
          } else {
            openSettings('models');
          }
          return;
        case 'file':
          handleOpenFileInIde(mention.relPath);
          return;
        case 'cas':
          return;
        default:
          assertNever(mention);
      }
    },
    [store, handleStudioPreviewFrontend, openSettings, handleOpenFileInIde],
  );

  const handleOpenProjectLocalLayer = (projectId: LayerId, localLayerId: LayerId): void => {
    setStatusNotice(null);
    setActionError(null);
    runAfterAutoSaveFlush(() => {
      store.openProjectLocalLayer(projectId, localLayerId);
    });
  };

  const handleCreateLocalLayer = async (targetProjectId?: LayerId): Promise<void> => {
    setActionError(null);
    setStatusNotice(null);
    setCreatingItem(true);
    try {
      const [flushed, fileFlushed] = await Promise.all([
        flushAutoSave(),
        filesStore.flushOpenFileSave(),
      ]);
      if (!flushed || !fileFlushed) {
        return;
      }
      const snap = store.getSnapshot();
      const projectId = targetProjectId ?? snap.activeWork.draft.id;
      const project = snap.catalog.find((layer) => layer.id === projectId);
      if (project === undefined || !isTopLevelProject(project)) {
        return;
      }

      const existingLocalsCount = snap.catalog.filter((layer) =>
        isProjectLocalLayer(layer, project.id),
      ).length;
      const localTitle = formatFluentMessage(l10n, 'lanes-studio-default-local-title', {
        index: existingLocalsCount + 1,
      });
      const localId = deriveLayerSlugId(
        localTitle,
        'local',
        snap.catalog.map((l) => l.id),
      );
      const localLayer: PromptLayerDef = normalizePromptLayer({
        id: localId,
        version: '1.0.0',
        title: localTitle,
        kind: 'vlayer',
        ownerProjectId: project.id,
      });
      const updatedProject: PromptLayerDef = normalizePromptLayer({
        ...project,
        includes: [...(project.includes ?? []), localId],
      });

      const res = await rpc.call('layers/saveBatch', {
        layers: [localLayer, updatedProject],
      });
      if (!res.ok) {
        setActionError(res.error.message);
        return;
      }
      store.applyPersistedLayers(res.value.layers, {
        activeRootId: project.id,
        focus: { kind: 'local-layer', layerId: localId },
      });
      onLayersPersisted?.(res.value.layers);
    } finally {
      setCreatingItem(false);
    }
  };

  const handleForkBaseIntoProject = async (baseLayerId: LayerId): Promise<void> => {
    setActionError(null);
    setStatusNotice(null);
    setCreatingItem(true);
    try {
      const [flushed, fileFlushed] = await Promise.all([
        flushAutoSave(),
        filesStore.flushOpenFileSave(),
      ]);
      if (!flushed || !fileFlushed) {
        return;
      }
      const snap = store.getSnapshot();
      const project = snap.activeWork.draft;
      const source = snap.catalog.find((layer) => layer.id === baseLayerId);
      if (snap.activeWork.isNew || !isTopLevelProject(project) || source === undefined) {
        return;
      }

      const {
        ownerProjectId: _oldOwner,
        folder: _oldFolder,
        ...restSource
      } = structuredClone(source);
      const forkedTitle = formatFluentMessage(l10n, 'lanes-fork-local-title', {
        title: source.title,
      });
      const forkedId = deriveLayerSlugId(
        source.title,
        'local',
        snap.catalog.map((l) => l.id),
      );
      const forkedLayer: PromptLayerDef = normalizePromptLayer({
        ...restSource,
        id: forkedId,
        title: forkedTitle,
        kind: 'vlayer',
        ownerProjectId: project.id,
      });
      const prevIncludes = project.includes ?? [];
      const nextIncludes = prevIncludes.includes(baseLayerId)
        ? prevIncludes.map((id) => (id === baseLayerId ? forkedId : id))
        : [...prevIncludes, forkedId];
      const updatedProject: PromptLayerDef = normalizePromptLayer({
        ...project,
        includes: nextIncludes,
      });

      const res = await rpc.call('layers/saveBatch', {
        layers: [forkedLayer, updatedProject],
      });
      if (!res.ok) {
        setActionError(res.error.message);
        return;
      }
      store.applyPersistedLayers(res.value.layers, {
        activeRootId: project.id,
        focus: { kind: 'local-layer', layerId: forkedId },
      });
      onLayersPersisted?.(res.value.layers);
      setStatusNotice(formatFluentMessage(l10n, 'lanes-fork-local-notice', { title: forkedTitle }));
    } finally {
      setCreatingItem(false);
    }
  };

  const handleOpenSaveSelfAsModule = (): void => {
    const snap = store.getSnapshot();
    setSaveModuleError(null);
    setSaveModuleTarget({
      kind: 'project-self',
      project: snap.activeWork.draft,
    });
  };

  const handleOpenSaveLocalAsModule = (projectId: LayerId, layerId: LayerId): void => {
    const snap = store.getSnapshot();
    const localLayer =
      snap.focusedLocalLayer?.layer.id === layerId
        ? snap.focusedLocalLayer.layer
        : snap.catalog.find((item) => item.id === layerId);
    if (localLayer === undefined) {
      return;
    }
    setSaveModuleError(null);
    setSaveModuleTarget({
      kind: 'local-layer',
      projectId,
      layer: localLayer,
    });
  };

  const handleOpenSaveLayerAsModule = (sourceLayer: PromptLayerDef): void => {
    setSaveModuleError(null);
    setSaveModuleTarget({
      kind: 'layer-copy',
      sourceLayer,
    });
  };

  const handleSaveModuleSubmit = async (request: SaveModuleRequest): Promise<void> => {
    setActionError(null);
    setSaveModuleError(null);
    setStatusNotice(null);
    setSavingWork(true);
    try {
      const [flushed, fileFlushed] = await Promise.all([
        flushAutoSave(),
        filesStore.flushOpenFileSave(),
      ]);
      if (!flushed || !fileFlushed) {
        const err = store.getSnapshot().autoSaveError;
        if (err !== undefined) {
          setSaveModuleError(err);
        }
        return;
      }

      const snap = store.getSnapshot();
      const refreshedRequest: SaveModuleRequest =
        request.kind === 'project-self' && snap.activeWork.draft.id === request.project.id
          ? { ...request, project: snap.activeWork.draft }
          : request;

      const plan = buildSaveModulePlan(refreshedRequest, snap.catalog);
      const validatedLayers: PromptLayerDef[] = [];
      for (const candidate of plan.layersToSave) {
        const parsed = promptLayerDefSchema.safeParse(candidate);
        if (!parsed.success) {
          setSaveModuleError(parsed.error.message);
          return;
        }
        validatedLayers.push(parsed.data);
      }

      let savedLayers: readonly PromptLayerDef[];
      if (validatedLayers.length === 1 && validatedLayers[0] !== undefined) {
        const res = await rpc.call('layers/save', { layer: validatedLayers[0] });
        if (!res.ok) {
          setSaveModuleError(res.error.message);
          return;
        }
        savedLayers = [res.value.layer];
      } else {
        const res = await rpc.call('layers/saveBatch', { layers: validatedLayers });
        if (!res.ok) {
          setSaveModuleError(res.error.message);
          return;
        }
        savedLayers = res.value.layers;
      }

      const shouldApplyFocus =
        plan.affectedRootId !== undefined &&
        plan.nextFocusIfActive !== undefined &&
        !snap.activeWork.isNew &&
        snap.activeWork.draft.id === plan.affectedRootId;

      store.applyPersistedLayers(
        savedLayers,
        shouldApplyFocus &&
          plan.affectedRootId !== undefined &&
          plan.nextFocusIfActive !== undefined
          ? { activeRootId: plan.affectedRootId, focus: plan.nextFocusIfActive }
          : undefined,
      );
      onLayersPersisted?.(savedLayers);

      const savedModule =
        savedLayers.find((item) => item.id === plan.newModule.id) ?? plan.newModule;
      onSavedLayer?.(savedModule);

      if (plan.layerIdToDelete !== undefined) {
        const delRes = await rpc.call('layers/delete', { layerId: plan.layerIdToDelete });
        if (delRes.ok) {
          store.removeCatalogLayers([plan.layerIdToDelete]);
          onDeletedLayers?.([plan.layerIdToDelete]);
          onDeletedLayer?.(plan.layerIdToDelete);
        } else {
          setActionError(delRes.error.message);
        }
      }

      setSaveModuleTarget(null);
      if (request.kind === 'local-layer' && request.linkToCurrentProject) {
        setStatusNotice(
          formatFluentMessage(l10n, 'lanes-save-module-notice-linked', {
            title: savedModule.title,
          }),
        );
      } else if (request.kind === 'project-self' && request.extractAndMount) {
        setStatusNotice(
          formatFluentMessage(l10n, 'lanes-save-module-notice-extracted', {
            title: savedModule.title,
          }),
        );
      } else {
        setStatusNotice(
          formatFluentMessage(l10n, 'lanes-save-module-notice-saved', {
            title: savedModule.title,
          }),
        );
      }
    } finally {
      setSavingWork(false);
    }
  };

  const handlePublishLocalToLibrary = async (localLayerId: LayerId): Promise<void> => {
    setActionError(null);
    setStatusNotice(null);
    setSavingWork(true);
    try {
      const [flushed, fileFlushed] = await Promise.all([
        flushAutoSave(),
        filesStore.flushOpenFileSave(),
      ]);
      if (!flushed || !fileFlushed) {
        return;
      }
      const snap = store.getSnapshot();
      const localLayer = snap.catalog.find((layer) => layer.id === localLayerId);
      if (localLayer === undefined) {
        return;
      }
      const { ownerProjectId: _stripped, ...restLocal } = structuredClone(localLayer);
      const publishedId = deriveLayerSlugId(
        localLayer.title,
        'layer',
        snap.catalog.map((l) => l.id),
      );
      const sharedCopy: PromptLayerDef = normalizePromptLayer({
        ...restLocal,
        id: publishedId,
        kind: 'vlayer',
      });
      const res = await rpc.call('layers/save', { layer: sharedCopy });
      if (!res.ok) {
        setActionError(res.error.message);
        return;
      }
      store.applyPersistedLayers([res.value.layer]);
      onLayersPersisted?.([res.value.layer]);
      onSavedLayer?.(res.value.layer);
      setStatusNotice(
        formatFluentMessage(l10n, 'lanes-local-published-notice', {
          title: res.value.layer.title,
        }),
      );
    } finally {
      setSavingWork(false);
    }
  };

  const persistCopyLayer = async (candidate: PromptLayerDef): Promise<boolean> => {
    setActionError(null);
    setSaveDialogError(null);
    setStatusNotice(null);

    const parsed = promptLayerDefSchema.safeParse(candidate);
    if (!parsed.success) {
      setSaveDialogError(parsed.error.message);
      return false;
    }

    setSavingWork(true);
    try {
      const res = await rpc.call('layers/save', { layer: parsed.data });
      if (!res.ok) {
        setSaveDialogError(res.error.message);
        return false;
      }
      const saved = res.value.layer;
      store.applyCreatedRootLayer(saved);
      onLayersPersisted?.([saved]);
      onSavedLayer?.(saved);
      setStatusNotice(
        formatFluentMessage(l10n, 'lanes-layer-saved-copy-notice', { title: saved.title }),
      );
      return true;
    } finally {
      setSavingWork(false);
    }
  };

  const handleSaveWorkAsCopy = (): void => {
    setSaveDialogError(null);
    setWorkSaveMode('save-copy');
  };

  const handleWorkSaveDialogSubmit = async (request: WorkSaveRequest): Promise<void> => {
    const flushed = await flushAutoSave();
    if (!flushed) {
      return;
    }
    const {
      summary: _prevSummary,
      folder: _prevFolder,
      tags: _prevTags,
      ownerProjectId: _prevOwner,
      ...draftRest
    } = store.getSnapshot().activeWork.draft;
    const candidate: PromptLayerDef = {
      ...draftRest,
      id: request.id,
      title: request.title,
      kind: request.kind,
      ...(request.summary !== undefined ? { summary: request.summary } : {}),
      ...(request.folder !== undefined ? { folder: request.folder } : {}),
      ...(request.tags !== undefined ? { tags: request.tags } : {}),
    };

    const ok = await persistCopyLayer(candidate);
    if (ok) {
      setWorkSaveMode(null);
    }
  };

  const handleExportLayer = async (layerId: LayerId, format: ExportBundleFormat): Promise<void> => {
    setActionError(null);
    const flushed = await flushAutoSave();
    if (!flushed) {
      return;
    }
    const res = await rpc.call('assets/exportBundle', {
      format,
      targetId: layerId,
    });
    if (res.ok) {
      triggerBase64Download(res.value.fileName, res.value.mimeType, res.value.bytesBase64);
    } else {
      setActionError(res.error.message);
    }
  };

  const handleDeleteLayer = async (layer: PromptLayerDef): Promise<void> => {
    setActionError(null);
    setStatusNotice(null);
    setDeletingLayerId(layer.id);
    try {
      await flushAutoSave();
      const snap = store.getSnapshot();

      // If deleting a Project-Local Layer, detach it cleanly from its owning Project's `includes` first.
      if (layer.ownerProjectId !== undefined) {
        const ownerProject = snap.catalog.find((item) => item.id === layer.ownerProjectId);
        if (ownerProject !== undefined && (ownerProject.includes ?? []).includes(layer.id)) {
          const nextIncludes = (ownerProject.includes ?? []).filter((id) => id !== layer.id);
          const { includes: _old, ...ownerRest } = ownerProject;
          const updatedOwner = normalizePromptLayer(
            nextIncludes.length > 0 ? { ...ownerRest, includes: nextIncludes } : ownerRest,
          );
          const saveOwnerRes = await rpc.call('layers/save', { layer: updatedOwner });
          if (saveOwnerRes.ok) {
            store.applyPersistedLayers([saveOwnerRes.value.layer]);
            onLayersPersisted?.([saveOwnerRes.value.layer]);
          }
        }
      }

      const cascade = isTopLevelProject(layer);
      const res = await rpc.call('layers/delete', {
        layerId: layer.id,
        ...(cascade ? { cascadeProjectLocal: true } : {}),
      });
      if (res.ok) {
        const deletedIds: readonly LayerId[] = [
          layer.id,
          ...(res.value.deletedLocalLayerIds ?? []),
        ];
        store.removeCatalogLayers(deletedIds);
        setStatusNotice(
          formatFluentMessage(l10n, 'lanes-recipe-deleted-notice', { title: layer.title }),
        );
        onDeletedLayers?.(deletedIds);
        onDeletedLayer?.(layer.id);
      } else {
        setActionError(res.error.message);
      }
    } finally {
      setDeletingLayerId(null);
    }
  };

  const handleRemoveStackLayer = (layerId: LayerId): void => {
    const snap = store.getSnapshot();
    const target = snap.catalog.find((item) => item.id === layerId);
    if (target !== undefined && isProjectLocalLayer(target, snap.activeWork.draft.id)) {
      void handleDeleteLayer(target);
      return;
    }
    store.removeBaseLayer(layerId);
  };

  const activeOpenings = readOpeningsCapability(state.folded.capabilities);
  const effectiveOpeningId =
    selectedOpeningId.length > 0 && activeOpenings.some((o) => o.id === selectedOpeningId)
      ? selectedOpeningId
      : (activeOpenings[0]?.id ?? '');

  const handleStartSession = async (): Promise<void> => {
    setActionError(null);
    setLaunchingSession(true);
    try {
      const [flushed, fileFlushed] = await Promise.all([
        flushAutoSave(),
        filesStore.flushOpenFileSave(),
      ]);
      if (!flushed || !fileFlushed) {
        const err = store.getSnapshot().autoSaveError;
        if (err !== undefined) {
          setActionError(err);
        }
        return;
      }
      const payload = store.getLaunchRpcPayload(effectiveOpeningId || undefined);
      const res = await rpc.call('sessions/createFromLayers', payload);
      if (res.ok) {
        if (onLaunchSession !== undefined) {
          onLaunchSession(res.value.sessionId);
        } else {
          setActiveSessionId(res.value.sessionId);
          setActivePanel('chat');
        }
      } else {
        setActionError(res.error.message);
      }
    } finally {
      setLaunchingSession(false);
    }
  };

  const existingLayerIds = state.catalog.map((item) => item.id);
  const existingFolders = useMemo(
    () =>
      buildFolderTree(
        state.catalog.filter((l) => l.ownerProjectId === undefined),
        [...customFoldersBySection.projects, ...customFoldersBySection.library],
      ).allFolderPaths,
    [state.catalog, customFoldersBySection],
  );
  const existingLibraryFolders = useMemo(
    () =>
      buildFolderTree(
        state.catalog.filter((l) => l.ownerProjectId === undefined && !isTopLevelProject(l)),
        customFoldersBySection.library,
      ).allFolderPaths,
    [state.catalog, customFoldersBySection.library],
  );
  const focusedBaseLayerId = state.focus.kind === 'base' ? state.focus.layerId : undefined;
  const focusedBaseLayer =
    focusedBaseLayerId !== undefined
      ? state.catalog.find((item) => item.id === focusedBaseLayerId)
      : undefined;

  const focusedEditableLayer =
    state.focus.kind === 'local-layer' && state.focusedLocalLayer !== undefined
      ? state.focusedLocalLayer.layer
      : state.activeWork.draft;
  const editingLocalLayer =
    state.focus.kind === 'local-layer' && state.focusedLocalLayer !== undefined;
  const activeFrontendPreviewSurface = frontendPreviewOverride ?? state.folded.sandboxUi;
  const mergedSandboxUiSourceLayerId = useMemo(
    () => resolveSandboxUiSourceLayerId(state.effectiveLayers),
    [state.effectiveLayers],
  );

  const renderRightDetailPane = () => {
    switch (state.focus.kind) {
      case 'self':
        return (
          <LayerEditorView
            layer={state.activeWork.draft}
            isProjectLocal={false}
            isProjectRoot={isProjectRoot}
            {...(studioActiveProjectId !== undefined ? { projectId: studioActiveProjectId } : {})}
            activeTab={state.activePrimitiveTab}
            inheritedFolded={state.inheritedFolded}
            effectiveFolded={state.folded}
            projectFolded={state.folded}
            stateTreeDiff={state.selfStateTreeDiff}
            capabilityDiffs={state.selfCapabilityDiffs}
            sectionDiffs={state.selfSectionDiffs}
            triggerDiffs={state.selfTriggerDiffs}
            layerTitles={layerTitles}
            onTabChange={(tab) => store.setActivePrimitiveTab(tab)}
            onUpsertSection={(sectionId, patch) => store.upsertDraftSection(sectionId, patch)}
            onMaskSection={(sectionId) => store.maskDraftSection(sectionId)}
            onRemoveSectionKey={(sectionId) => store.removeDraftSectionKey(sectionId)}
            onMoveSection={(sectionId, direction) => store.moveDraftSection(sectionId, direction)}
            onReorderSection={(sourceId, targetIndex) =>
              store.reorderDraftSection(sourceId, targetIndex)
            }
            onUpsertTrigger={(triggerId, patch) => store.upsertDraftTrigger(triggerId, patch)}
            onMaskTrigger={(triggerId) => store.maskDraftTrigger(triggerId)}
            onRemoveTriggerKey={(triggerId) => store.removeDraftTriggerKey(triggerId)}
            onMoveTrigger={(triggerId, direction) => store.moveDraftTrigger(triggerId, direction)}
            onReorderTrigger={(sourceId, targetIndex) =>
              store.reorderDraftTrigger(sourceId, targetIndex)
            }
            onUpsertStateField={(fieldKey, schema) => store.upsertDraftStateField(fieldKey, schema)}
            onRemoveStateFieldKey={(fieldKey) => store.removeDraftStateFieldKey(fieldKey)}
            onSetInitialStateMerge={(initialStateMerge) =>
              store.setDraftInitialStateMerge(initialStateMerge)
            }
            onMountCapability={(capId, initialValue) => store.mountCapability(capId, initialValue)}
            onSetCapabilityConfig={(capId, value) => store.setDraftCapabilityConfig(capId, value)}
            onMaskCapability={(capId) => store.maskDraftCapability(capId)}
            onRemoveCapabilityKey={(capId) => store.removeDraftCapabilityKey(capId)}
            onPromoteToRecipe={() => store.promoteToRecipe()}
            onUpsertScript={(scriptId, script) => store.upsertDraftScript(scriptId, script)}
            onMaskScript={(scriptId) => store.maskDraftScript(scriptId)}
            onRemoveScriptKey={(scriptId) => store.removeDraftScriptKey(scriptId)}
            onUpsertTable={(tableKey, data) => store.upsertDraftTable(tableKey, data)}
            onMaskTable={(tableKey) => store.maskDraftTable(tableKey)}
            onRemoveTableKey={(tableKey) => store.removeDraftTableKey(tableKey)}
            onSetSandboxUi={(surface) => store.setDraftSandboxUi(surface)}
            onSetPermissions={(permissions) => store.setDraftPermissions(permissions)}
            onSetRemoteInput={(layerId, lock) => store.setDraftRemoteInput(layerId, lock)}
            {...(isProjectRoot ? { onSaveSelfAsModule: handleOpenSaveSelfAsModule } : {})}
            onOpenFullFrontendPreview={handleOpenFullFrontendPreview}
            {...(mergedSandboxUiSourceLayerId !== undefined
              ? { sandboxUiSourceLayerId: mergedSandboxUiSourceLayerId }
              : {})}
            onReferenceInAiChat={handleReferenceInAiChat}
          />
        );

      case 'local-layer': {
        const localCtx = state.focusedLocalLayer;
        if (localCtx === undefined) {
          return null;
        }
        const localLayerIndex = state.effectiveLayers.findIndex(
          (item) => item.id === localCtx.layer.id,
        );
        const localSandboxUiSourceLayerId =
          localCtx.layer.sandboxUi !== undefined
            ? localCtx.layer.sandboxUi === null
              ? undefined
              : localCtx.layer.id
            : localLayerIndex >= 0
              ? resolveSandboxUiSourceLayerId(state.effectiveLayers.slice(0, localLayerIndex))
              : mergedSandboxUiSourceLayerId;
        return (
          <LayerEditorView
            layer={localCtx.layer}
            isProjectLocal={true}
            {...(studioActiveProjectId !== undefined ? { projectId: studioActiveProjectId } : {})}
            activeTab={state.activePrimitiveTab}
            inheritedFolded={localCtx.inheritedFolded}
            effectiveFolded={localCtx.effectiveFolded}
            projectFolded={state.folded}
            stateTreeDiff={localCtx.stateTreeDiff}
            capabilityDiffs={localCtx.capabilityDiffs}
            sectionDiffs={localCtx.sectionDiffs}
            triggerDiffs={localCtx.triggerDiffs}
            layerTitles={layerTitles}
            onTabChange={(tab) => store.setActivePrimitiveTab(tab)}
            onUpsertSection={(sectionId, patch) => store.upsertDraftSection(sectionId, patch)}
            onMaskSection={(sectionId) => store.maskDraftSection(sectionId)}
            onRemoveSectionKey={(sectionId) => store.removeDraftSectionKey(sectionId)}
            onMoveSection={(sectionId, direction) => store.moveDraftSection(sectionId, direction)}
            onReorderSection={(sourceId, targetIndex) =>
              store.reorderDraftSection(sourceId, targetIndex)
            }
            onUpsertTrigger={(triggerId, patch) => store.upsertDraftTrigger(triggerId, patch)}
            onMaskTrigger={(triggerId) => store.maskDraftTrigger(triggerId)}
            onRemoveTriggerKey={(triggerId) => store.removeDraftTriggerKey(triggerId)}
            onMoveTrigger={(triggerId, direction) => store.moveDraftTrigger(triggerId, direction)}
            onReorderTrigger={(sourceId, targetIndex) =>
              store.reorderDraftTrigger(sourceId, targetIndex)
            }
            onUpsertStateField={(fieldKey, schema) => store.upsertDraftStateField(fieldKey, schema)}
            onRemoveStateFieldKey={(fieldKey) => store.removeDraftStateFieldKey(fieldKey)}
            onSetInitialStateMerge={(initialStateMerge) =>
              store.setDraftInitialStateMerge(initialStateMerge)
            }
            onMountCapability={(capId, initialValue) => store.mountCapability(capId, initialValue)}
            onSetCapabilityConfig={(capId, value) => store.setDraftCapabilityConfig(capId, value)}
            onMaskCapability={(capId) => store.maskDraftCapability(capId)}
            onRemoveCapabilityKey={(capId) => store.removeDraftCapabilityKey(capId)}
            onUpsertScript={(scriptId, script) => store.upsertDraftScript(scriptId, script)}
            onMaskScript={(scriptId) => store.maskDraftScript(scriptId)}
            onRemoveScriptKey={(scriptId) => store.removeDraftScriptKey(scriptId)}
            onUpsertTable={(tableKey, data) => store.upsertDraftTable(tableKey, data)}
            onMaskTable={(tableKey) => store.maskDraftTable(tableKey)}
            onRemoveTableKey={(tableKey) => store.removeDraftTableKey(tableKey)}
            onSetSandboxUi={(surface) => store.setDraftSandboxUi(surface)}
            onSetPermissions={(permissions) => store.setDraftPermissions(permissions)}
            onSetRemoteInput={(layerId, lock) => store.setDraftRemoteInput(layerId, lock)}
            onPublishLocalToLibrary={handlePublishLocalToLibrary}
            onSaveLocalAsModule={(layerId) =>
              handleOpenSaveLocalAsModule(state.activeWork.draft.id, layerId)
            }
            onExportLocalLayer={(layerId) => handleExportLayer(layerId, 'vlayer')}
            onOpenFullFrontendPreview={handleOpenFullFrontendPreview}
            {...(localSandboxUiSourceLayerId !== undefined
              ? { sandboxUiSourceLayerId: localSandboxUiSourceLayerId }
              : {})}
            onReferenceInAiChat={handleReferenceInAiChat}
          />
        );
      }

      case 'merged':
        return (
          <>
            <CrossLayerOverridesBar
              overrides={state.crossLayerOverrides}
              linearizedLayerCount={state.totalLayerCount}
              layerTitles={layerTitles}
              onSelectOverride={(item) => {
                store.selectMergedOverview(item.primitive);
              }}
            />
            <FoldedPrimitivesView
              activeTab={state.activePrimitiveTab}
              onTabChange={(tab) => store.setActivePrimitiveTab(tab)}
              {...(studioActiveProjectId !== undefined ? { projectId: studioActiveProjectId } : {})}
              folded={state.folded}
              inheritedFolded={state.inheritedFolded}
              selfDraft={state.activeWork.draft}
              removedSections={state.removedSections}
              removedTriggers={state.removedTriggers}
              stateTreeDiff={state.mergedStateTreeDiff}
              capabilityDiffs={state.mergedCapabilityDiffs}
              sectionDiffs={state.mergedSectionDiffs}
              triggerDiffs={state.mergedTriggerDiffs}
              layerTitles={layerTitles}
              onUpsertSectionPatch={(sectionId, patch) =>
                store.upsertDraftSection(sectionId, patch)
              }
              onSuppressSection={(sectionId) => store.suppressSection(sectionId)}
              onRestoreSection={(sectionId) => store.restoreSection(sectionId)}
              onMoveMergedSection={(sectionId, direction) =>
                store.moveMergedSection(sectionId, direction)
              }
              onReorderMergedSection={(sourceId, targetIndex) =>
                store.reorderMergedSection(sourceId, targetIndex)
              }
              onResetSectionOrder={() => store.resetRootSectionOrder()}
              onUpsertTriggerPatch={(triggerId, patch) =>
                store.upsertDraftTrigger(triggerId, patch)
              }
              onSuppressTrigger={(triggerId) => store.suppressTrigger(triggerId)}
              onRestoreTrigger={(triggerId) => store.restoreTrigger(triggerId)}
              onMountCapability={(capId, initialValue) =>
                store.mountCapability(capId, initialValue)
              }
              onSetCapabilityConfig={(capId, value) => store.setDraftCapabilityConfig(capId, value)}
              onMaskCapability={(capId) => store.maskDraftCapability(capId)}
              onRemoveCapabilityKey={(capId) => store.removeDraftCapabilityKey(capId)}
              onPromoteToRecipe={() => store.promoteToRecipe()}
              onOpenFullFrontendPreview={handleOpenFullFrontendPreview}
              onJumpToEditSandboxUi={handleJumpToEditSandboxUi}
              {...(mergedSandboxUiSourceLayerId !== undefined
                ? { sandboxUiSourceLayerId: mergedSandboxUiSourceLayerId }
                : {})}
              onReferenceInAiChat={handleReferenceInAiChat}
            />
          </>
        );

      case 'base':
        if (focusedBaseLayer === undefined) {
          return null;
        }
        return (
          <BaseLayerReadonlyView
            layer={focusedBaseLayer}
            {...(studioActiveProjectId !== undefined ? { projectId: studioActiveProjectId } : {})}
            activeTab={state.activePrimitiveTab}
            layerTitles={layerTitles}
            canForkIntoProject={isProjectRoot}
            onTabChange={(tab) => store.setActivePrimitiveTab(tab)}
            onForkIntoProject={handleForkBaseIntoProject}
            onSaveAsModule={handleOpenSaveLayerAsModule}
            onOpenStandalone={handleOpenLayer}
            onOpenFullFrontendPreview={handleOpenFullFrontendPreview}
            onReferenceInAiChat={handleReferenceInAiChat}
          />
        );

      default:
        return assertNever(state.focus);
    }
  };

  const openTextFile = filesSnap.openFile.kind === 'text' ? filesSnap.openFile : undefined;
  const unifiedAutoSaveStatus: AutoSaveStatus =
    state.autoSaveStatus === 'error' || openTextFile?.saveStatus === 'error'
      ? 'error'
      : state.autoSaveStatus === 'saving' || openTextFile?.saveStatus === 'saving'
        ? 'saving'
        : 'saved';
  const unifiedHasPendingDirty = state.dirtyLayerIds.length > 0 || (openTextFile?.dirty ?? false);
  const unifiedAutoSaveError = state.autoSaveError ?? openTextFile?.saveError;

  const countFiles = (nodes: readonly WorkspaceEntryNode[]): number => {
    let total = 0;
    for (const node of nodes) {
      total += node.kind === 'file' ? 1 : countFiles(node.children);
    }
    return total;
  };
  const projectFileCount = countFiles(filesSnap.unitSnapshot?.tree ?? []);

  const unitDiagnostics = filesSnap.unitSnapshot?.diagnostics ?? [];
  const diagnosticCount =
    unitDiagnostics.length +
    (state.foldError !== undefined ? 1 : 0) +
    (state.gateRejection !== undefined ? 1 : 0);
  const hasDiagnosticError =
    state.foldError !== undefined || unitDiagnostics.some((diag) => diag.severity === 'error');

  return (
    <div
      className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-surface-canvas"
      data-layer-algebra-workbench="true"
    >
      {/* ① Single Sleek 48px Top Studio Bar */}
      <StudioHeaderBar
        activeWork={state.activeWork}
        focus={state.focus}
        {...(state.focusedLocalLayer !== undefined
          ? { focusedLocalLayer: state.focusedLocalLayer.layer }
          : {})}
        catalogOpen={explorerOpen}
        docPropsOpen={docPropsOpen}
        launchingSession={launchingSession}
        availableOpenings={activeOpenings}
        selectedOpeningId={effectiveOpeningId}
        studioViewMode={studioViewMode}
        onChangeStudioViewMode={setStudioViewMode}
        onToggleWorkspaceCatalog={() => handleCatalogOpenChange(!explorerOpen)}
        onToggleDocProps={() => setDocPropsOpen((prev) => !prev)}
        onSelectProjectRoot={() => {
          void filesStore.closeFile();
          store.selectSelfLayer();
        }}
        onUpdateTitle={(title) => store.updateDraftMeta({ title })}
        onUpdateKind={(kind) => store.updateDraftMeta({ kind })}
        onSelectOpeningId={setSelectedOpeningId}
        hasSandboxUi={state.folded.sandboxUi !== undefined}
        onOpenFrontendPreview={() => {
          setFrontendPreviewOverride(null);
          setFrontendPreviewOpen(true);
        }}
        onStartSession={handleStartSession}
        onReferenceInAiChat={handleReferenceInAiChat}
      />

      {/* Shared On-Demand Projects & Modules Popover Panel (accessible across both views) */}
      <WorkspaceCatalogPopover
        open={explorerOpen}
        {...(catalogSection !== undefined ? { section: catalogSection } : {})}
        sectionNonce={catalogSectionNonce}
        onOpenChange={handleCatalogOpenChange}
        catalog={state.catalog}
        activeWork={state.activeWork}
        focus={state.focus}
        baseEntryIds={state.baseEntryIds}
        pendingCodeTrust={pendingCodeTrust}
        loadingCatalog={loadingCatalog}
        creatingItem={creatingItem}
        deletingLayerId={deletingLayerId}
        rpc={rpc}
        importStore={importStore}
        customFoldersBySection={customFoldersBySection}
        onCustomFoldersChange={setCustomFoldersBySection}
        onCreateProject={async (folder) => {
          setTemplateTargetFolder(folder);
          handleCatalogOpenChange(false);
          setTemplateDialogOpen(true);
        }}
        onCreateLibraryLayer={async (folder) => {
          await createAndPersistRootLayer('vlayer', folder);
        }}
        onCreateLocalLayerForProject={handleCreateLocalLayer}
        onOpenLayer={handleOpenLayer}
        onOpenProjectLocalLayer={handleOpenProjectLocalLayer}
        onAddBaseLayer={(layerId) => {
          store.addBaseLayer(layerId);
        }}
        onForkIntoCurrentProject={handleForkBaseIntoProject}
        onPublishLocalToLibrary={handlePublishLocalToLibrary}
        onSaveLayerAsModule={handleOpenSaveLayerAsModule}
        onSaveLocalAsModule={(projectId, localLayer) =>
          handleOpenSaveLocalAsModule(projectId, localLayer.id)
        }
        onExportLayer={handleExportLayer}
        onDeleteLayer={handleDeleteLayer}
        onLayersMovedFolder={(layerIds, folder) => {
          const movedSet = new Set<LayerId>(layerIds);
          const normalized = tryNormalizeFolderPath(folder);
          const mutated = store
            .getSnapshot()
            .catalog.filter((item) => movedSet.has(item.id))
            .map((item) => {
              const { folder: _prev, ...rest } = item;
              return normalizePromptLayer(
                normalized !== undefined ? { ...rest, folder: normalized } : rest,
              );
            });
          if (mutated.length > 0) {
            store.applyExternalLayerMutations({ mutatedLayers: mutated });
          }
        }}
        onRefreshCatalog={() => {
          onRefreshCatalog?.();
        }}
        onReferenceInAiChat={handleReferenceInAiChat}
        onStatusNotice={(msg) => setStatusNotice(msg)}
        onActionError={(msg) => setActionError(msg)}
      />

      {studioViewMode === 'agentic' ? (
        <AgenticStudioView
          studioAgentController={studioAgentController}
          algebraStore={store}
          filesStore={filesStore}
          rpc={rpc}
          catalog={state.catalog}
          activeRootDraft={state.activeWork.draft}
          focusedLayer={focusedBaseLayer ?? focusedEditableLayer}
          folded={state.folded}
          projectMediaAssets={projectMediaAssets}
          layerTitles={layerTitles}
          treeCollapsed={agenticTreeCollapsed}
          composerFocusNonce={composerFocusNonce}
          {...(pendingComposerInject !== undefined ? { pendingComposerInject } : {})}
          turnGitCheckpoints={turnGitCheckpoints}
          onUndoTurnGitCheckpoint={handleUndoTurnGitCheckpoint}
          onOpenGitHistory={() => setGitDialogOpen(true)}
          onToggleTreeCollapsed={handleToggleAgenticTreeCollapsed}
          onSelectProject={handleOpenLayer}
          onOpenModuleLibrary={() => openCatalogPopover('library')}
          onOpenImageGen={() => setTreeImageGenOpen(true)}
          onPreviewFrontend={handleStudioPreviewFrontend}
          onOpenFullFrontendPreview={handleOpenFullFrontendPreview}
          onOpenFileInIde={handleOpenFileInIde}
          onNavigateToMention={handleNavigateToMention}
          onInjectPrompt={handleInjectStudioPrompt}
          onBeforeDiskFileMutation={handleBeforeDiskFileMutation}
          onOpenSettings={() => openSettings('models')}
        />
      ) : (
        /* IDE View Body: Precision Layer Stack / Project File Navigator + Direct Editor + Optional AI Copilot */
        <div data-geometric-studio-grid="true" className="flex min-h-0 flex-1 overflow-hidden">
          {/* ② Left Panel: Collapsible Layer Stack OR On-Disk Project File Tree */}
          {stackWorkbenchOpen && (
            <div className="flex min-h-0 w-64 shrink-0 flex-col border-r border-border-subtle bg-surface-panel">
              <div
                role="tablist"
                aria-label={formatFluentMessage(l10n, 'lanes-eng-nav-tabs-aria')}
                className="grid h-9 shrink-0 grid-cols-2 gap-1 border-b border-border-subtle bg-surface-elevated/60 p-1"
              >
                <button
                  type="button"
                  role="tab"
                  data-engineering-nav-tab="layers"
                  aria-selected={engineeringNavMode === 'layers'}
                  onClick={() => setEngineeringNavMode('layers')}
                  className={cn(
                    'flex items-center justify-center gap-1.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer',
                    engineeringNavMode === 'layers'
                      ? 'bg-surface-canvas text-fg-primary shadow-2xs ring-1 ring-inset ring-border-subtle'
                      : 'text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  <Layers className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {formatFluentMessage(l10n, 'lanes-eng-nav-layers')}
                  </span>
                </button>

                <button
                  type="button"
                  role="tab"
                  data-engineering-nav-tab="files"
                  aria-selected={engineeringNavMode === 'files'}
                  onClick={() => setEngineeringNavMode('files')}
                  className={cn(
                    'flex items-center justify-center gap-1.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer',
                    engineeringNavMode === 'files'
                      ? 'bg-surface-canvas text-fg-primary shadow-2xs ring-1 ring-inset ring-border-subtle'
                      : 'text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  <FolderTree className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {formatFluentMessage(l10n, 'lanes-eng-nav-files')}
                  </span>
                </button>
              </div>

              {engineeringNavMode === 'files' ? (
                <WorkspaceFileTreePane
                  filesStore={filesStore}
                  onBeforeDeleteEntry={handleBeforeDiskFileMutation}
                  onOpenImageGen={() => setTreeImageGenOpen(true)}
                  onReferenceInAiChat={handleReferenceInAiChat}
                />
              ) : (
                <StackWorkbenchPane
                  draft={state.activeWork.draft}
                  isProjectRoot={isProjectRoot}
                  selfOccupancy={state.selfOccupancy}
                  baseEntryIds={state.baseEntryIds}
                  stackTree={state.stackTree}
                  totalLayerCount={state.totalLayerCount}
                  focus={state.focus}
                  creatingLocalLayer={creatingItem}
                  onSelectMergedOverview={() => {
                    void filesStore.closeFile();
                    store.selectMergedOverview();
                  }}
                  onSelectSelfLayer={() => {
                    void filesStore.closeFile();
                    store.selectSelfLayer();
                  }}
                  onSelectStackLayer={(layerId) => {
                    void filesStore.closeFile();
                    store.selectStackLayer(layerId);
                  }}
                  onRemoveBaseLayer={handleRemoveStackLayer}
                  onMoveBaseLayer={(layerId, direction) => store.moveBaseLayer(layerId, direction)}
                  onReorderBaseLayer={(sourceLayerId, targetIndex) =>
                    store.reorderBaseLayer(sourceLayerId, targetIndex)
                  }
                  onClearBaseLayers={() => store.clearBaseLayers()}
                  onCreateProjectLocalLayer={() => handleCreateLocalLayer()}
                  {...(isProjectRoot ? { onSaveSelfAsModule: handleOpenSaveSelfAsModule } : {})}
                  onSaveLocalLayerAsModule={(layerId) =>
                    handleOpenSaveLocalAsModule(state.activeWork.draft.id, layerId)
                  }
                  onOpenBasePicker={() => setLayerPickerMode('add-base')}
                  onReferenceInAiChat={handleReferenceInAiChat}
                />
              )}
            </div>
          )}

          {/* ③ Center Column: Direct Precision Editor (Structured Layer Forms OR On-Disk Source Editor) */}
          <section
            data-composer-detail-stage="true"
            className="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-4"
          >
            {state.foldError !== undefined && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-status-danger/50 bg-status-danger/10 px-4 py-3 text-xs text-status-danger"
              >
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {formatFluentMessage(l10n, 'lanes-fold-error', {
                    code: state.foldError.code,
                    message: state.foldError.message,
                  })}
                </span>
              </div>
            )}

            {state.gateRejection !== undefined && (
              <div
                role="alert"
                className="flex items-center justify-between gap-3 rounded-xl border border-status-warning/50 bg-status-warning/10 px-4 py-3 text-xs text-status-warning"
              >
                <div className="flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {state.gateRejection.kind === 'has-when-predicate'
                      ? formatFluentMessage(l10n, 'lanes-gate-when-blocked', {
                          blockId: state.gateRejection.blockId,
                          when: state.gateRejection.when,
                        })
                      : formatFluentMessage(l10n, 'lanes-gate-macro-blocked', {
                          blockId: state.gateRejection.blockId,
                          macro: state.gateRejection.matchedMacro,
                        })}
                  </span>
                </div>
                <Button variant="ghost" size="sm" onClick={() => store.clearGateRejection()}>
                  {formatFluentMessage(l10n, 'common-action-close')}
                </Button>
              </div>
            )}

            {statusNotice !== null && (
              <div
                data-studio-status-notice="true"
                className="flex items-center justify-between gap-2 rounded-lg border border-status-success/40 bg-status-success/10 px-3 py-2 text-xs text-status-success"
              >
                <span>{statusNotice}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2"
                  onClick={() => setStatusNotice(null)}
                >
                  {formatFluentMessage(l10n, 'common-action-close')}
                </Button>
              </div>
            )}

            {actionError !== null && (
              <Badge variant="danger">
                {formatFluentMessage(l10n, 'lanes-board-save-error', { message: actionError })}
              </Badge>
            )}

            {filesSnap.openFile.kind !== 'idle' ? (
              <WorkspaceFileEditorPane
                filesStore={filesStore}
                folded={state.folded}
                projectTitle={activeWorkDisplayTitle}
                onOpenFullFrontendPreview={handleOpenFullFrontendPreview}
                onReferenceInAiChat={handleReferenceInAiChat}
              />
            ) : (
              renderRightDetailPane()
            )}
          </section>

          {/* ④ Right Panel: Collapsible Studio AI Agent Copilot Dock */}
          {studioAgentOpen && (
            <StudioAgentPane
              controller={studioAgentController}
              catalog={state.catalog}
              mediaAssetsOverride={projectMediaAssets}
              workspaceTree={filesSnap.unitSnapshot?.tree ?? []}
              activeFolded={state.folded}
              activeRootDraft={state.activeWork.draft}
              focusedLayer={focusedBaseLayer ?? focusedEditableLayer}
              layerTitles={layerTitles}
              {...(pendingComposerInject !== undefined ? { pendingComposerInject } : {})}
              turnGitCheckpoints={turnGitCheckpoints}
              onUndoTurnGitCheckpoint={handleUndoTurnGitCheckpoint}
              onOpenGitHistory={() => setGitDialogOpen(true)}
              onFocusLayer={(layerId) => {
                store.openLayerForEditing(layerId);
              }}
              onPreviewFrontend={handleStudioPreviewFrontend}
              onOpenFileInIde={handleOpenFileInIde}
              onNavigateToMention={handleNavigateToMention}
              onClose={() => {
                setStudioAgentOpen(false);
                setPendingComposerInject(undefined);
              }}
            />
          )}
        </div>
      )}

      {/* ⑤ Unified 3-Zone 32px Studio Bottom Bar (dock toggles + calm status telemetry + context summary) */}
      <StudioBottomBar
        studioViewMode={studioViewMode}
        stackWorkbenchOpen={stackWorkbenchOpen}
        agenticTreeOpen={!agenticTreeCollapsed}
        projectFileCount={projectFileCount}
        studioAgentOpen={studioAgentOpen}
        studioAgentBusy={studioAgentBusy}
        autoSaveStatus={unifiedAutoSaveStatus}
        hasPendingDirty={unifiedHasPendingDirty}
        {...(unifiedAutoSaveError !== undefined ? { autoSaveError: unifiedAutoSaveError } : {})}
        gitStatus={gitSnap.status}
        diagnosticCount={diagnosticCount}
        hasDiagnosticError={hasDiagnosticError}
        totalLayerCount={state.totalLayerCount}
        estimatedPrefixTokens={state.estimatedPrefixTokens}
        onToggleStackWorkbench={() => setStackWorkbenchOpen((prev) => !prev)}
        onToggleAgenticTree={handleToggleAgenticTreeCollapsed}
        onToggleStudioAgent={() => {
          setStudioAgentOpen((prev) => {
            if (prev) {
              setPendingComposerInject(undefined);
            }
            return !prev;
          });
        }}
        onRetryAutoSave={() => {
          void Promise.all([flushAutoSave(), filesStore.flushOpenFileSave()]);
        }}
        onOpenWorkspaceGit={() => setGitDialogOpen(true)}
        onOpenCompilePreview={() => setCompilePreviewOpen(true)}
      />

      {/* Cross-Genre Starter Project Template Dialog */}
      <CreateProjectTemplateDialog
        open={templateDialogOpen}
        {...(templateTargetFolder !== undefined ? { targetFolder: templateTargetFolder } : {})}
        creating={creatingItem}
        onOpenChange={(nextOpen) => {
          setTemplateDialogOpen(nextOpen);
          if (!nextOpen) {
            setTemplateTargetFolder(undefined);
          }
        }}
        onConfirmCreate={handleConfirmCreateTemplateProject}
      />

      {/* Shared Project File-Tree AI Image Generation Dialog */}
      <ImageGenDialog
        open={treeImageGenOpen}
        onOpenChange={setTreeImageGenOpen}
        rpc={rpc}
        onOpenSettings={() => {
          setTreeImageGenOpen(false);
          openSettings('models');
        }}
        {...(studioActiveProjectId !== undefined ? { projectId: studioActiveProjectId } : {})}
        availableMediaAssets={projectMediaAssets}
        onMediaSaved={(output) => {
          if (output.asset.relPath !== undefined) {
            filesStore.recordTouchedFile(output.asset.relPath);
          }
          void filesStore.refreshTree();
          void studioAgentController.refreshMediaAssets();
          void workspaceGitStore.refreshStatus();
        }}
        onGenerated={() => {
          setTreeImageGenOpen(false);
        }}
      />

      {/* Document / Layer Properties Modal Dialog */}
      <DocPropertiesDrawer
        open={docPropsOpen}
        onOpenChange={setDocPropsOpen}
        layer={focusedEditableLayer}
        isNew={!editingLocalLayer && state.activeWork.isNew}
        isProjectLocal={editingLocalLayer}
        existingFolders={existingFolders}
        saving={savingWork}
        onUpdateMeta={(patch) => store.updateDraftMeta(patch)}
        {...(!editingLocalLayer ? { onSaveWorkAsCopy: handleSaveWorkAsCopy } : {})}
      />

      {/* Single-Purpose External Module Picker Dialog */}
      <LayerPickerDialog
        open={layerPickerMode !== null}
        mode={layerPickerMode ?? 'add-base'}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setLayerPickerMode(null);
          }
        }}
        catalog={state.catalog}
        activeWork={state.activeWork}
        baseEntryIds={state.baseEntryIds}
        deletingLayerId={deletingLayerId}
        onAddBaseLayer={(layerId) => {
          store.addBaseLayer(layerId);
        }}
        onOpenLayerAsWork={handleOpenLayer}
        onDeleteLayer={handleDeleteLayer}
      />

      {/* On-Demand Compile Preview & Trigger Probe Dialog */}
      <CompilePreviewDialog
        open={compilePreviewOpen}
        onOpenChange={setCompilePreviewOpen}
        folded={state.folded}
        totalLayerCount={state.totalLayerCount}
        estimatedPrefixTokens={state.estimatedPrefixTokens}
        {...(state.hostCompiledTier0 !== undefined
          ? { hostCompiledTier0: state.hostCompiledTier0 }
          : {})}
        targetLabel={activeWorkDisplayTitle}
      />

      {/* Full-Window Live Custom HTML UI Preview Dialog */}
      <FrontendPreviewDialog
        open={frontendPreviewOpen && activeFrontendPreviewSurface !== undefined}
        onOpenChange={(nextOpen) => {
          setFrontendPreviewOpen(nextOpen);
          if (!nextOpen) {
            setFrontendPreviewOverride(null);
          }
        }}
        {...(activeFrontendPreviewSurface !== undefined
          ? { surface: activeFrontendPreviewSurface }
          : {})}
        folded={state.folded}
        targetLabel={activeWorkDisplayTitle}
        onJumpToEditor={handleJumpToEditSandboxUi}
      />

      {/* Save Layer as Reusable Module Dialog */}
      <SaveModuleDialog
        target={saveModuleTarget}
        existingLayerIds={existingLayerIds}
        existingFolders={
          existingLibraryFolders.length > 0 ? existingLibraryFolders : existingFolders
        }
        saving={savingWork}
        errorMessage={saveModuleError}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setSaveModuleTarget(null);
            setSaveModuleError(null);
          }
        }}
        onSubmit={handleSaveModuleSubmit}
      />

      {/* Progressive Dual-Layer Workspace Git Version Control Dialog */}
      <WorkspaceGitDialog
        open={gitDialogOpen}
        onOpenChange={setGitDialogOpen}
        store={workspaceGitStore}
        projectTitle={activeWorkDisplayTitle}
      />

      {/* Save As Copy Dialog */}
      <WorkSaveDialog
        open={workSaveMode !== null}
        mode={workSaveMode ?? 'save-copy'}
        draft={state.activeWork.draft}
        hasCustomId={state.activeWork.hasCustomId}
        baseLayerCount={state.baseEntryIds.length}
        existingLayerIds={existingLayerIds}
        existingFolders={existingFolders}
        saving={savingWork}
        errorMessage={saveDialogError}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setWorkSaveMode(null);
          }
        }}
        onSubmit={handleWorkSaveDialogSubmit}
      />
    </div>
  );
}
