import { useLocalization } from '@fluent/react';
import {
  assertNever,
  type LayerId,
  type PromptLayerDef,
  promptLayerDefSchema,
  readOpeningsCapability,
  type SessionId,
} from '@virtualism/shared';
import { ShieldAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { formatFluentMessage } from '../shared/i18n.ts';
import { Badge, Button, type CanvasNavigationIntent, useTavernShell } from '../shared/ui.ts';
import {
  createLayerAlgebraStore,
  DRAFT_TWEAK_LAYER_ID,
  type LayerAlgebraWorkbenchStore,
} from './prompt-lanes-board/model/layer-algebra-store.ts';
import { buildLayerTitleMap } from './prompt-lanes-board/model/tree-diff.ts';
import { CompilePreviewDialog } from './prompt-lanes-board/ui/compile-preview-dialog.tsx';
import { CrossLayerOverridesBar } from './prompt-lanes-board/ui/cross-layer-overrides-bar.tsx';
import { FoldedPrimitivesView } from './prompt-lanes-board/ui/folded-primitives-view.tsx';
import { LayerEditorView } from './prompt-lanes-board/ui/layer-editor-view.tsx';
import { LayerPickerDialog } from './prompt-lanes-board/ui/layer-picker-dialog.tsx';
import {
  RecipeSaveDialog,
  type RecipeSaveRequest,
} from './prompt-lanes-board/ui/recipe-save-dialog.tsx';
import { StackWorkbenchPane } from './prompt-lanes-board/ui/stack-workbench-pane.tsx';
import { StudioHeaderBar } from './prompt-lanes-board/ui/studio-header-bar.tsx';

export {
  buildCollapsibleStackTree,
  type CrossLayerOverrideItem,
  computeLayerOccupancy,
  extractCrossLayerOverrides,
  type FourDotOccupancy,
  type GeometricOperator,
  type OverrideDiffSummary,
  type StackTreeNode,
  type StudioPrimitiveKey,
  wouldCreateIncludeCycle,
} from './prompt-lanes-board/model/geometric-matrix.ts';
export {
  type ActiveLayerEditorState,
  type ActiveLayerPreviewState,
  createLayerAlgebraStore,
  DRAFT_TWEAK_LAYER_ID,
  type DraftLayerMetaPatch,
  type DraftTweakState,
  deriveLayerSlugId,
  type EditingRecipeMeta,
  estimateFoldedPrefixTokens,
  type LayerAlgebraWorkbenchState,
  type LayerAlgebraWorkbenchStore,
  type LayerFoldError,
  type SaveRecipeInput,
  type SaveTweakLayerInput,
  type StudioFocusMode,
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

export interface PromptLanesBoardWidgetProps {
  readonly layers: readonly PromptLayerDef[];
  readonly navigationIntent?: CanvasNavigationIntent;
  readonly initialEntryStack?: readonly LayerId[];
  readonly initialRecipeId?: LayerId;
  readonly algebraStore?: LayerAlgebraWorkbenchStore;
  readonly onSavedLayer?: (layer: PromptLayerDef) => void;
  readonly onDeletedLayer?: (layerId: LayerId) => void;
  readonly onLaunchSession?: (sessionId: SessionId) => void;
}

export function PromptLanesBoardWidget({
  layers,
  navigationIntent,
  initialEntryStack,
  initialRecipeId,
  algebraStore: externalAlgebraStore,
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

  const [layerPickerOpen, setLayerPickerOpen] = useState(false);
  const [compilePreviewOpen, setCompilePreviewOpen] = useState(false);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [savingRecipe, setSavingRecipe] = useState(false);
  const [savingLayer, setSavingLayer] = useState(false);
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
          if (
            layers.length > 0 &&
            store.selectLayerForEditing(navigationIntent.layerId, { ensureInStack: 'replace' })
          ) {
            appliedIntentKeyRef.current = intentKey;
          }
          return;
        case 'push-to-stack':
          if (layers.some((l) => l.id === navigationIntent.layerId)) {
            store.pushLayer(navigationIntent.layerId);
            store.selectFoldedView();
            appliedIntentKeyRef.current = intentKey;
          }
          return;
        case 'set-stack':
          if (layers.length > 0 || navigationIntent.layerIds.length === 0) {
            store.setEntryStack(navigationIntent.layerIds);
            appliedIntentKeyRef.current = intentKey;
          }
          return;
        case 'edit-recipe':
          if (
            layers.length > 0 &&
            store.selectLayerForEditing(navigationIntent.recipeId, { ensureInStack: 'replace' })
          ) {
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
      if (store.selectLayerForEditing(initialRecipeId, { ensureInStack: 'replace' })) {
        appliedIntentKeyRef.current = intentKey;
      }
      return;
    }

    if (initialEntryStack !== undefined) {
      store.setEntryStack(initialEntryStack);
      appliedIntentKeyRef.current = intentKey;
    }
  }, [layers, navigationIntent, initialEntryStack, initialRecipeId, intentKey, store]);

  // Live host compilation preview via `layers/previewStack` for active focus (Merged Overview or Single Layer)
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

  const draftOverlayLabel = formatFluentMessage(l10n, 'lanes-stack-draft-label');
  const layerTitles = useMemo(
    () =>
      buildLayerTitleMap(state.catalog, {
        draftOverlay: { layerId: DRAFT_TWEAK_LAYER_ID, title: draftOverlayLabel },
        ...(state.activeLayerEditor !== undefined
          ? { extraLayers: [state.activeLayerEditor.draft] }
          : {}),
      }),
    [state.catalog, state.activeLayerEditor, draftOverlayLabel],
  );

  const handleSaveActiveLayer = async (): Promise<void> => {
    const editor = state.activeLayerEditor;
    if (editor === undefined) {
      return;
    }
    setActionError(null);
    setStatusNotice(null);

    const parsed = promptLayerDefSchema.safeParse(editor.draft);
    if (!parsed.success) {
      setActionError(parsed.error.message);
      return;
    }

    setSavingLayer(true);
    try {
      const res = await rpc.call('layers/save', { layer: parsed.data });
      if (!res.ok) {
        setActionError(res.error.message);
        return;
      }
      const saved = res.value.layer;
      store.applySavedLayer(saved);
      setStatusNotice(
        formatFluentMessage(l10n, 'lanes-layer-saved-notice', { title: saved.title }),
      );
      onSavedLayer?.(saved);
    } finally {
      setSavingLayer(false);
    }
  };

  const handleSaveRecipeSubmit = async (request: RecipeSaveRequest): Promise<void> => {
    setSaveDialogError(null);
    setActionError(null);
    setStatusNotice(null);

    let layerToSave: PromptLayerDef | undefined;
    switch (request.mode) {
      case 'update-recipe':
      case 'create-recipe':
        layerToSave = store.buildRecipeLayerDef({
          id: request.id,
          title: request.title,
          ...(request.summary !== undefined ? { summary: request.summary } : {}),
        });
        break;
      case 'create-tweak':
        layerToSave = store.buildTweakLayerDef({
          id: request.id,
          title: request.title,
          ...(request.summary !== undefined ? { summary: request.summary } : {}),
        });
        break;
      default:
        assertNever(request);
    }

    if (layerToSave === undefined) {
      return;
    }

    setSavingRecipe(true);
    try {
      const res = await rpc.call('layers/save', { layer: layerToSave });
      if (!res.ok) {
        setSaveDialogError(res.error.message);
        return;
      }

      const saved = res.value.layer;
      if (request.mode === 'create-tweak') {
        store.applySavedTweak(saved);
        setStatusNotice(formatFluentMessage(l10n, 'lanes-tweak-saved', { title: saved.title }));
      } else {
        store.applySavedRecipe(saved);
        setStatusNotice(
          formatFluentMessage(
            l10n,
            request.mode === 'update-recipe'
              ? 'lanes-recipe-updated-notice'
              : 'lanes-recipe-saved-notice',
            { title: saved.title },
          ),
        );
      }
      setSaveDialogOpen(false);
      onSavedLayer?.(saved);
    } finally {
      setSavingRecipe(false);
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

  const isSingleLayerMode = state.focus.kind === 'layer' && state.activeLayerEditor !== undefined;
  const activePreviewFolded =
    isSingleLayerMode && state.activeLayerPreview !== undefined
      ? state.activeLayerPreview.folded
      : state.folded;
  const activeOpenings = readOpeningsCapability(activePreviewFolded.capabilities);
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

  const effectiveLayerCount = isSingleLayerMode
    ? (state.activeLayerPreview?.linearizedLayers.length ?? 1)
    : state.linearizedLayers.length + (state.hasDraftChanges ? 1 : 0);
  const existingLayerIds = state.catalog.map((item) => item.id);
  const runtimeTargetLabel = isSingleLayerMode
    ? state.activeLayerEditor.draft.title.trim() || state.activeLayerEditor.draft.id
    : formatFluentMessage(l10n, 'lanes-runtime-target-folded');

  return (
    <div className="flex flex-col gap-3.5" data-layer-algebra-workbench="true">
      <StudioHeaderBar
        focus={state.focus}
        {...(state.activeLayerEditor !== undefined
          ? { activeLayerEditor: state.activeLayerEditor }
          : {})}
        {...(state.editingRecipe !== undefined ? { editingRecipe: state.editingRecipe } : {})}
        isEditingRecipeDirty={state.isEditingRecipeDirty}
        effectiveLayerCount={effectiveLayerCount}
        estimatedPrefixTokens={state.estimatedPrefixTokens}
        activeToolCount={activePreviewFolded.activeToolNames.length}
        hasDraftChanges={state.hasDraftChanges}
        canSaveRecipe={state.canSaveRecipe}
        savingLayer={savingLayer}
        launchingSession={launchingSession}
        availableOpenings={activeOpenings}
        selectedOpeningId={effectiveOpeningId}
        onSelectOpeningId={setSelectedOpeningId}
        onOpenCompilePreview={() => setCompilePreviewOpen(true)}
        onSaveActiveLayer={handleSaveActiveLayer}
        onDetachRecipe={() => store.detachEditingRecipe()}
        onOpenSaveDialog={() => {
          setSaveDialogError(null);
          setSaveDialogOpen(true);
        }}
        onStartSession={handleStartSession}
      />

      {/* On-Demand Available Layers Picker Dialog */}
      <LayerPickerDialog
        open={layerPickerOpen}
        onOpenChange={setLayerPickerOpen}
        catalog={state.catalog}
        entryLayerIds={state.entryLayerIds}
        focus={state.focus}
        {...(state.editingRecipe !== undefined ? { editingRecipe: state.editingRecipe } : {})}
        deletingLayerId={deletingLayerId}
        onPushLayer={(layerId) => store.pushLayer(layerId)}
        onSelectLayerForEdit={(layerId) => {
          setStatusNotice(null);
          setActionError(null);
          store.selectLayerForEditing(layerId);
        }}
        onDeleteLayer={handleDeleteLayer}
      />

      {/* On-Demand Compile Preview & Trigger Probe Dialog */}
      <CompilePreviewDialog
        open={compilePreviewOpen}
        onOpenChange={setCompilePreviewOpen}
        folded={activePreviewFolded}
        estimatedPrefixTokens={state.estimatedPrefixTokens}
        {...(state.hostCompiledTier0 !== undefined
          ? { hostCompiledTier0: state.hostCompiledTier0 }
          : {})}
        targetLabel={runtimeTargetLabel}
      />

      <RecipeSaveDialog
        open={saveDialogOpen}
        onOpenChange={setSaveDialogOpen}
        {...(state.editingRecipe !== undefined ? { editingRecipe: state.editingRecipe } : {})}
        entryLayerIds={state.entryLayerIds}
        draftTweak={state.draftTweak}
        hasDraftChanges={state.hasDraftChanges}
        existingLayerIds={existingLayerIds}
        saving={savingRecipe}
        errorMessage={saveDialogError}
        onSubmit={handleSaveRecipeSubmit}
      />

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
        <div className="flex items-center justify-between gap-2 rounded-lg border border-status-success/40 bg-status-success/10 px-3 py-2 text-xs text-status-success">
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

      {/* Focused 2-Column Master-Detail Layout (Left: Active Layer Stack | Right: Properties & Tree Diff) */}
      <div
        data-geometric-studio-grid="true"
        className="grid items-start gap-4 lg:grid-cols-[280px_minmax(0,1fr)]"
      >
        {/* Left Pane (280px): Active Layer Stack & Collapsible Dependency Tree */}
        <StackWorkbenchPane
          entryLayerIds={state.entryLayerIds}
          stackTree={state.stackTree}
          linearizedCount={state.linearizedLayers.length}
          hasDraftChanges={state.hasDraftChanges}
          focus={state.focus}
          {...(state.editingRecipe !== undefined ? { editingRecipe: state.editingRecipe } : {})}
          isEditingRecipeDirty={state.isEditingRecipeDirty}
          onSelectFolded={() => store.selectFoldedView()}
          onSelectLayerForEdit={(layerId) => {
            setStatusNotice(null);
            setActionError(null);
            store.selectLayerForEditing(layerId);
          }}
          onRemoveLayer={(layerId) => store.removeLayer(layerId)}
          onMoveLayer={(layerId, direction) => store.moveLayer(layerId, direction)}
          onReorderLayer={(sourceLayerId, targetIndex) =>
            store.reorderLayer(sourceLayerId, targetIndex)
          }
          onClearStack={() => store.clearStack()}
          onResetDraftTweaks={() => store.resetDraftTweaks()}
          onOpenLayerPicker={() => setLayerPickerOpen(true)}
          onCreateNewLayer={() => {
            setStatusNotice(null);
            setActionError(null);
            store.startCreateNewLayer();
          }}
        />

        {/* Right Pane (minmax(0, 1fr)): Active Layer Properties & Tree Diff Editor / Merged Overview */}
        <section data-composer-detail-stage="true" className="flex min-w-0 flex-col gap-3.5">
          {isSingleLayerMode &&
          state.activeLayerEditor !== undefined &&
          state.activeLayerPreview !== undefined ? (
            <LayerEditorView
              editor={state.activeLayerEditor}
              catalog={state.catalog}
              activeTab={state.activePrimitiveTab}
              inheritedFolded={state.activeLayerPreview.inheritedFolded}
              effectiveFolded={state.activeLayerPreview.folded}
              stateTreeDiff={state.activeLayerPreview.stateTreeDiff}
              capabilityDiffs={state.activeLayerPreview.capabilityDiffs}
              sectionDiffs={state.activeLayerPreview.sectionDiffs}
              triggerDiffs={state.activeLayerPreview.triggerDiffs}
              layerTitles={layerTitles}
              saving={savingLayer}
              onTabChange={(tab) => store.setActivePrimitiveTab(tab)}
              onUpdateMeta={(patch) => store.updateDraftMeta(patch)}
              onUpsertSection={(sectionId, patch) => store.upsertDraftSection(sectionId, patch)}
              onMaskSection={(sectionId) => store.maskDraftSection(sectionId)}
              onRemoveSectionKey={(sectionId) => store.removeDraftSectionKey(sectionId)}
              onUpsertTrigger={(triggerId, patch) => store.upsertDraftTrigger(triggerId, patch)}
              onMaskTrigger={(triggerId) => store.maskDraftTrigger(triggerId)}
              onRemoveTriggerKey={(triggerId) => store.removeDraftTriggerKey(triggerId)}
              onUpsertStateField={(fieldKey, schema) =>
                store.upsertDraftStateField(fieldKey, schema)
              }
              onRemoveStateFieldKey={(fieldKey) => store.removeDraftStateFieldKey(fieldKey)}
              onSetInitialStateMerge={(initialStateMerge) =>
                store.setDraftInitialStateMerge(initialStateMerge)
              }
              onAddInclude={(depId) => store.addDraftInclude(depId)}
              onRemoveInclude={(depId) => store.removeDraftInclude(depId)}
              onMoveInclude={(depId, direction) => store.moveDraftInclude(depId, direction)}
              onSetCapabilityMode={(capId, mode) => store.setDraftCapabilityMode(capId, mode)}
              onSetCapabilityConfig={(capId, value) => store.setDraftCapabilityConfig(capId, value)}
              onSaveLayer={handleSaveActiveLayer}
              onResetDraft={() => store.resetActiveLayerDraft()}
            />
          ) : (
            <>
              <CrossLayerOverridesBar
                overrides={state.crossLayerOverrides}
                linearizedLayerCount={state.linearizedLayers.length}
                layerTitles={layerTitles}
                onSelectOverride={(item) => {
                  store.selectFoldedView(item.primitive);
                }}
              />
              <FoldedPrimitivesView
                activeTab={state.activePrimitiveTab}
                onTabChange={(tab) => store.setActivePrimitiveTab(tab)}
                folded={state.folded}
                draftTweak={state.draftTweak}
                removedSections={state.removedSections}
                removedTriggers={state.removedTriggers}
                stateTreeDiff={state.stateTreeDiff}
                capabilityDiffs={state.capabilityDiffs}
                sectionDiffs={state.sectionDiffs}
                triggerDiffs={state.triggerDiffs}
                layerTitles={layerTitles}
                onUpsertSectionPatch={(sectionId, patch) =>
                  store.upsertSectionPatch(sectionId, patch)
                }
                onSuppressSection={(sectionId) => store.suppressSection(sectionId)}
                onRestoreSection={(sectionId) => store.restoreSection(sectionId)}
                onUpsertTriggerPatch={(triggerId, patch) =>
                  store.upsertTriggerPatch(triggerId, patch)
                }
                onSuppressTrigger={(triggerId) => store.suppressTrigger(triggerId)}
                onRestoreTrigger={(triggerId) => store.restoreTrigger(triggerId)}
                onToggleCapability={(capabilityId, enabled) =>
                  store.toggleCapability(capabilityId, enabled)
                }
              />
            </>
          )}
        </section>
      </div>
    </div>
  );
}
