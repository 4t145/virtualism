import { useLocalization } from '@fluent/react';
import {
  assertNever,
  type ExportBundleFormat,
  type LayerId,
  type PendingCodeTrustSummary,
  type PromptLayerDef,
  promptLayerDefSchema,
  readOpeningsCapability,
  type SessionId,
} from '@virtualism/shared';
import { ShieldAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createBundleImportApi, createBundleImportFlowStore } from '../features/bundle-import.ts';
import { formatFluentMessage } from '../shared/i18n.ts';
import { Badge, Button, type CanvasNavigationIntent, useTavernShell } from '../shared/ui.ts';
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
import {
  createLayerAlgebraStore,
  type LayerAlgebraWorkbenchStore,
} from './prompt-lanes-board/model/layer-algebra-store.ts';
import { buildLayerTitleMap } from './prompt-lanes-board/model/tree-diff.ts';
import { BaseLayerReadonlyView } from './prompt-lanes-board/ui/base-layer-readonly-view.tsx';
import { CompilePreviewDialog } from './prompt-lanes-board/ui/compile-preview-dialog.tsx';
import { CrossLayerOverridesBar } from './prompt-lanes-board/ui/cross-layer-overrides-bar.tsx';
import { DocPropertiesDrawer } from './prompt-lanes-board/ui/doc-properties-drawer.tsx';
import { FoldedPrimitivesView } from './prompt-lanes-board/ui/folded-primitives-view.tsx';
import { LayerEditorView } from './prompt-lanes-board/ui/layer-editor-view.tsx';
import {
  LayerPickerDialog,
  type LayerPickerMode,
} from './prompt-lanes-board/ui/layer-picker-dialog.tsx';
import { StackWorkbenchPane } from './prompt-lanes-board/ui/stack-workbench-pane.tsx';
import { StudioExplorerPane } from './prompt-lanes-board/ui/studio-explorer-pane.tsx';
import { StudioHeaderBar } from './prompt-lanes-board/ui/studio-header-bar.tsx';
import {
  WorkSaveDialog,
  type WorkSaveMode,
  type WorkSaveRequest,
} from './prompt-lanes-board/ui/work-save-dialog.tsx';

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
  createLayerAlgebraStore,
  type DraftLayerMetaPatch,
  deriveLayerSlugId,
  estimateFoldedPrefixTokens,
  hasOwnLayerPatches,
  type LayerAlgebraWorkbenchState,
  type LayerAlgebraWorkbenchStore,
  type LayerFoldError,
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
};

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
  readonly navigationIntent?: CanvasNavigationIntent;
  readonly initialEntryStack?: readonly LayerId[];
  readonly initialRecipeId?: LayerId;
  readonly algebraStore?: LayerAlgebraWorkbenchStore;
  readonly onRefreshCatalog?: () => void;
  readonly onSavedLayer?: (layer: PromptLayerDef) => void;
  readonly onDeletedLayer?: (layerId: LayerId) => void;
  readonly onLaunchSession?: (sessionId: SessionId) => void;
}

export function PromptLanesBoardWidget({
  layers,
  pendingCodeTrust = [],
  loadingCatalog = false,
  navigationIntent,
  initialEntryStack,
  initialRecipeId,
  algebraStore: externalAlgebraStore,
  onRefreshCatalog,
  onSavedLayer,
  onDeletedLayer,
  onLaunchSession,
}: PromptLanesBoardWidgetProps) {
  const { l10n } = useLocalization();
  const { rpc, setActiveSessionId, setActivePanel } = useTavernShell();
  const store = useMemo(
    () => externalAlgebraStore ?? createLayerAlgebraStore(),
    [externalAlgebraStore],
  );
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  const onRefreshCatalogRef = useRef(onRefreshCatalog);
  onRefreshCatalogRef.current = onRefreshCatalog;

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

  const [explorerOpen, setExplorerOpen] = useState(true);
  const [docPropsOpen, setDocPropsOpen] = useState(false);
  const [layerPickerMode, setLayerPickerMode] = useState<LayerPickerMode | null>(null);
  const [compilePreviewOpen, setCompilePreviewOpen] = useState(false);
  const [workSaveMode, setWorkSaveMode] = useState<WorkSaveMode | null>(null);
  const [savingWork, setSavingWork] = useState(false);
  const [saveDialogError, setSaveDialogError] = useState<string | null>(null);
  const [deletingLayerId, setDeletingLayerId] = useState<LayerId | null>(null);
  const [launchingSession, setLaunchingSession] = useState(false);
  const [selectedOpeningId, setSelectedOpeningId] = useState<string>('');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const appliedIntentKeyRef = useRef<string>('');
  const intentKey =
    navigationIntent !== undefined
      ? `intent:${navigationIntent.seq}:${navigationIntent.kind}`
      : initialRecipeId !== undefined
        ? `recipe:${initialRecipeId}`
        : initialEntryStack !== undefined
          ? `stack:${initialEntryStack.join(',')}`
          : '';

  useEffect(() => {
    store.loadCatalog(layers);

    if (intentKey.length === 0 || appliedIntentKeyRef.current === intentKey) {
      return;
    }

    if (navigationIntent !== undefined) {
      switch (navigationIntent.kind) {
        case 'create-layer':
          store.startCreateNewLayer();
          appliedIntentKeyRef.current = intentKey;
          return;
        case 'edit-layer':
          if (layers.length > 0 && store.openLayerForEditing(navigationIntent.layerId)) {
            appliedIntentKeyRef.current = intentKey;
          }
          return;
        case 'push-to-stack':
          if (layers.some((l) => l.id === navigationIntent.layerId)) {
            store.pushToWorkBaseStack(navigationIntent.layerId);
            appliedIntentKeyRef.current = intentKey;
          }
          return;
        case 'set-stack':
          if (layers.length > 0 || navigationIntent.layerIds.length === 0) {
            store.openWorkWithBaseStack(navigationIntent.layerIds);
            appliedIntentKeyRef.current = intentKey;
          }
          return;
        case 'edit-recipe':
          if (layers.length > 0 && store.openLayerForEditing(navigationIntent.recipeId)) {
            appliedIntentKeyRef.current = intentKey;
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
      }
      return;
    }

    if (initialEntryStack !== undefined) {
      store.openWorkWithBaseStack(initialEntryStack);
      appliedIntentKeyRef.current = intentKey;
    }
  }, [layers, navigationIntent, initialEntryStack, initialRecipeId, intentKey, store]);

  // Live host compilation preview via `layers/previewStack` for the unified active work
  const previewPayload = store.getPreviewRpcPayload();
  const previewSignature = JSON.stringify(previewPayload);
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

  const layerTitles = useMemo(
    () =>
      buildLayerTitleMap(state.catalog, {
        extraLayers: [{ ...state.activeWork.draft, title: activeWorkDisplayTitle }],
      }),
    [state.catalog, state.activeWork.draft, activeWorkDisplayTitle],
  );

  const persistLayer = async (
    candidate: PromptLayerDef,
    noticeKey: 'lanes-layer-saved-notice' | 'lanes-layer-saved-copy-notice',
    fromDialog: boolean,
  ): Promise<boolean> => {
    setActionError(null);
    setSaveDialogError(null);
    setStatusNotice(null);

    const parsed = promptLayerDefSchema.safeParse(candidate);
    if (!parsed.success) {
      if (fromDialog) {
        setSaveDialogError(parsed.error.message);
      } else {
        setActionError(parsed.error.message);
      }
      return false;
    }

    setSavingWork(true);
    try {
      const res = await rpc.call('layers/save', { layer: parsed.data });
      if (!res.ok) {
        if (fromDialog) {
          setSaveDialogError(res.error.message);
        } else {
          setActionError(res.error.message);
        }
        return false;
      }
      const saved = res.value.layer;
      store.applySavedWork(saved);
      setStatusNotice(formatFluentMessage(l10n, noticeKey, { title: saved.title }));
      onSavedLayer?.(saved);
      return true;
    } finally {
      setSavingWork(false);
    }
  };

  const handleSaveWork = (): void => {
    const draft = state.activeWork.draft;
    if (draft.title.trim().length === 0) {
      setSaveDialogError(null);
      setWorkSaveMode('save-untitled');
      return;
    }
    void persistLayer(draft, 'lanes-layer-saved-notice', false);
  };

  const handleSaveWorkAsCopy = (): void => {
    setSaveDialogError(null);
    setWorkSaveMode('save-copy');
  };

  const handleWorkSaveDialogSubmit = async (request: WorkSaveRequest): Promise<void> => {
    const {
      summary: _prevSummary,
      folder: _prevFolder,
      tags: _prevTags,
      ...draftRest
    } = state.activeWork.draft;
    const candidate: PromptLayerDef = {
      ...draftRest,
      id: request.id,
      title: request.title,
      kind: request.kind,
      ...(request.summary !== undefined ? { summary: request.summary } : {}),
      ...(request.folder !== undefined ? { folder: request.folder } : {}),
      ...(request.tags !== undefined ? { tags: request.tags } : {}),
    };

    if (request.mode === 'save-untitled') {
      store.updateDraftMeta({
        id: request.id,
        title: request.title,
        kind: request.kind,
        folder: request.folder ?? '',
        tags: request.tags ?? [],
        ...(request.summary !== undefined ? { summary: request.summary } : { summary: '' }),
        ...(request.hasCustomId ? { markCustomId: true } : {}),
      });
    }

    const ok = await persistLayer(
      candidate,
      request.mode === 'save-copy' ? 'lanes-layer-saved-copy-notice' : 'lanes-layer-saved-notice',
      true,
    );
    if (ok) {
      setWorkSaveMode(null);
    }
  };

  const handleExportLayer = async (layerId: LayerId, format: ExportBundleFormat): Promise<void> => {
    setActionError(null);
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
      const res = await rpc.call('layers/delete', { layerId: layer.id });
      if (res.ok) {
        store.removeCatalogLayer(layer.id);
        setStatusNotice(
          formatFluentMessage(l10n, 'lanes-recipe-deleted-notice', { title: layer.title }),
        );
        onDeletedLayer?.(layer.id);
      } else {
        setActionError(res.error.message);
      }
    } finally {
      setDeletingLayerId(null);
    }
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
    () => buildFolderTree(state.catalog).allFolderPaths,
    [state.catalog],
  );
  const focusedBaseLayerId = state.focus.kind === 'base' ? state.focus.layerId : undefined;
  const focusedBaseLayer =
    focusedBaseLayerId !== undefined
      ? state.catalog.find((item) => item.id === focusedBaseLayerId)
      : undefined;

  const renderRightDetailPane = () => {
    switch (state.focus.kind) {
      case 'self':
        return (
          <LayerEditorView
            editor={state.activeWork}
            activeTab={state.activePrimitiveTab}
            inheritedFolded={state.inheritedFolded}
            effectiveFolded={state.folded}
            stateTreeDiff={state.selfStateTreeDiff}
            capabilityDiffs={state.selfCapabilityDiffs}
            sectionDiffs={state.selfSectionDiffs}
            triggerDiffs={state.selfTriggerDiffs}
            layerTitles={layerTitles}
            onTabChange={(tab) => store.setActivePrimitiveTab(tab)}
            onUpsertSection={(sectionId, patch) => store.upsertDraftSection(sectionId, patch)}
            onMaskSection={(sectionId) => store.maskDraftSection(sectionId)}
            onRemoveSectionKey={(sectionId) => store.removeDraftSectionKey(sectionId)}
            onUpsertTrigger={(triggerId, patch) => store.upsertDraftTrigger(triggerId, patch)}
            onMaskTrigger={(triggerId) => store.maskDraftTrigger(triggerId)}
            onRemoveTriggerKey={(triggerId) => store.removeDraftTriggerKey(triggerId)}
            onUpsertStateField={(fieldKey, schema) => store.upsertDraftStateField(fieldKey, schema)}
            onRemoveStateFieldKey={(fieldKey) => store.removeDraftStateFieldKey(fieldKey)}
            onSetInitialStateMerge={(initialStateMerge) =>
              store.setDraftInitialStateMerge(initialStateMerge)
            }
            onSetCapabilityMode={(capId, mode) => store.setDraftCapabilityMode(capId, mode)}
            onSetCapabilityConfig={(capId, value) => store.setDraftCapabilityConfig(capId, value)}
            onPromoteToRecipe={() => store.promoteToRecipeAndEnableOpenings()}
            onUpsertScript={(scriptId, script) => store.upsertDraftScript(scriptId, script)}
            onMaskScript={(scriptId) => store.maskDraftScript(scriptId)}
            onRemoveScriptKey={(scriptId) => store.removeDraftScriptKey(scriptId)}
            onUpsertTable={(tableKey, data) => store.upsertDraftTable(tableKey, data)}
            onMaskTable={(tableKey) => store.maskDraftTable(tableKey)}
            onRemoveTableKey={(tableKey) => store.removeDraftTableKey(tableKey)}
            onSetSandboxUi={(surface) => store.setDraftSandboxUi(surface)}
            onSetPermissions={(permissions) => store.setDraftPermissions(permissions)}
            onSetRemoteInput={(layerId, lock) => store.setDraftRemoteInput(layerId, lock)}
          />
        );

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
              onUpsertTriggerPatch={(triggerId, patch) =>
                store.upsertDraftTrigger(triggerId, patch)
              }
              onSuppressTrigger={(triggerId) => store.suppressTrigger(triggerId)}
              onRestoreTrigger={(triggerId) => store.restoreTrigger(triggerId)}
              onToggleCapability={(capabilityId, enabled) =>
                store.toggleCapability(capabilityId, enabled)
              }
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
            activeTab={state.activePrimitiveTab}
            layerTitles={layerTitles}
            onTabChange={(tab) => store.setActivePrimitiveTab(tab)}
            onOpenStandalone={(layerId) => {
              setStatusNotice(null);
              setActionError(null);
              store.openLayerForEditing(layerId);
            }}
          />
        );

      default:
        return assertNever(state.focus);
    }
  };

  return (
    <div
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-surface-canvas"
      data-layer-algebra-workbench="true"
    >
      {/* ① Single Sleek 48px Top IDE Bar */}
      <StudioHeaderBar
        activeWork={state.activeWork}
        explorerOpen={explorerOpen}
        docPropsOpen={docPropsOpen}
        saving={savingWork}
        launchingSession={launchingSession}
        availableOpenings={activeOpenings}
        selectedOpeningId={effectiveOpeningId}
        onToggleExplorer={() => setExplorerOpen((prev) => !prev)}
        onToggleDocProps={() => setDocPropsOpen((prev) => !prev)}
        onUpdateTitle={(title) => store.updateDraftMeta({ title })}
        onUpdateKind={(kind) => store.updateDraftMeta({ kind })}
        onSelectOpeningId={setSelectedOpeningId}
        onOpenCompilePreview={() => setCompilePreviewOpen(true)}
        onSaveWork={handleSaveWork}
        onStartSession={handleStartSession}
      />

      {/* Unified Full-Height 3-Pane IDE Body */}
      <div data-geometric-studio-grid="true" className="flex min-h-0 flex-1 overflow-hidden">
        {/* ② Column 1: Collapsible IDE Resource Explorer */}
        {explorerOpen && (
          <StudioExplorerPane
            catalog={state.catalog}
            activeWork={state.activeWork}
            baseEntryIds={state.baseEntryIds}
            pendingCodeTrust={pendingCodeTrust}
            loadingCatalog={loadingCatalog}
            deletingLayerId={deletingLayerId}
            rpc={rpc}
            importStore={importStore}
            onCreateNewWork={(folder) => {
              setStatusNotice(null);
              setActionError(null);
              store.startCreateNewLayer(folder !== undefined ? { folder } : undefined);
            }}
            onOpenLayer={(layerId) => {
              setStatusNotice(null);
              setActionError(null);
              store.openLayerForEditing(layerId);
            }}
            onAddBaseLayer={(layerId) => {
              store.addBaseLayer(layerId);
            }}
            onExportLayer={handleExportLayer}
            onDeleteLayer={handleDeleteLayer}
            onRefreshCatalog={() => {
              onRefreshCatalog?.();
            }}
            onStatusNotice={(msg) => setStatusNotice(msg)}
          />
        )}

        {/* ③ Column 2: Compact Layer Structure Stack */}
        <StackWorkbenchPane
          draft={state.activeWork.draft}
          selfOccupancy={state.selfOccupancy}
          baseEntryIds={state.baseEntryIds}
          stackTree={state.stackTree}
          totalLayerCount={state.totalLayerCount}
          focus={state.focus}
          onSelectMergedOverview={() => store.selectMergedOverview()}
          onSelectSelfLayer={() => store.selectSelfLayer()}
          onSelectBaseLayer={(layerId) => store.selectBaseLayer(layerId)}
          onRemoveBaseLayer={(layerId) => store.removeBaseLayer(layerId)}
          onMoveBaseLayer={(layerId, direction) => store.moveBaseLayer(layerId, direction)}
          onReorderBaseLayer={(sourceLayerId, targetIndex) =>
            store.reorderBaseLayer(sourceLayerId, targetIndex)
          }
          onClearBaseLayers={() => store.clearBaseLayers()}
          onOpenBasePicker={() => setLayerPickerMode('add-base')}
        />

        {/* ④ Column 3: Spacious Content Canvas */}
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

          {docPropsOpen && (
            <DocPropertiesDrawer
              activeWork={state.activeWork}
              existingFolders={existingFolders}
              saving={savingWork}
              onUpdateMeta={(patch) => store.updateDraftMeta(patch)}
              onResetDraft={() => store.resetActiveWorkDraft()}
              onSaveWorkAsCopy={handleSaveWorkAsCopy}
            />
          )}

          {renderRightDetailPane()}
        </section>
      </div>

      {/* Single-Purpose Layer Picker Dialog ('add-base' / 'open-doc') */}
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
        onOpenLayerAsWork={(layerId) => {
          setStatusNotice(null);
          setActionError(null);
          store.openLayerForEditing(layerId);
        }}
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

      {/* Unified Work Save / Save As Copy Dialog */}
      <WorkSaveDialog
        open={workSaveMode !== null}
        mode={workSaveMode ?? 'save-untitled'}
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
