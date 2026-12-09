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
  type LayerAlgebraWorkbenchStore,
} from './prompt-lanes-board/model/layer-algebra-store.ts';
import { CrossLayerOverridesBar } from './prompt-lanes-board/ui/cross-layer-overrides-bar.tsx';
import { FoldedPrimitivesView } from './prompt-lanes-board/ui/folded-primitives-view.tsx';
import { LayerEditorView } from './prompt-lanes-board/ui/layer-editor-view.tsx';
import {
  RecipeSaveDialog,
  type RecipeSaveRequest,
} from './prompt-lanes-board/ui/recipe-save-dialog.tsx';
import { RuntimeProjectionPane } from './prompt-lanes-board/ui/runtime-projection-pane.tsx';
import { StackWorkbenchPane } from './prompt-lanes-board/ui/stack-workbench-pane.tsx';
import { StudioHeaderBar } from './prompt-lanes-board/ui/studio-header-bar.tsx';

export {
  buildCollapsibleStackTree,
  type CrossLayerOverrideItem,
  computeLayerOccupancy,
  extractCrossLayerOverrides,
  type FourDotOccupancy,
  type GeometricOperator,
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

  // Live host compilation preview via `layers/previewStack` for active focus (`∑` or single layer $L_i$)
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
        onCreateNewLayer={() => {
          setStatusNotice(null);
          setActionError(null);
          store.startCreateNewLayer();
        }}
        onSaveActiveLayer={handleSaveActiveLayer}
        onDetachRecipe={() => store.detachEditingRecipe()}
        onOpenSaveDialog={() => {
          setSaveDialogError(null);
          setSaveDialogOpen(true);
        }}
        onStartSession={handleStartSession}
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

      {/* 3-Column Geometric IDE (Z × X × T) */}
      <div
        data-geometric-studio-grid="true"
        className="grid items-start gap-4 lg:grid-cols-[290px_minmax(0,1fr)] xl:grid-cols-[300px_minmax(0,1fr)_370px]"
      >
        {/* Left Column (Z Axis): Film Stack DAG Tree + 100% Algebraically Closed Catalog */}
        <StackWorkbenchPane
          catalog={state.catalog}
          entryLayerIds={state.entryLayerIds}
          stackTree={state.stackTree}
          linearizedCount={state.linearizedLayers.length}
          hasDraftChanges={state.hasDraftChanges}
          focus={state.focus}
          {...(state.editingRecipe !== undefined ? { editingRecipe: state.editingRecipe } : {})}
          isEditingRecipeDirty={state.isEditingRecipeDirty}
          deletingLayerId={deletingLayerId}
          onSelectFolded={() => store.selectFoldedView()}
          onSelectLayerForEdit={(layerId) => {
            setStatusNotice(null);
            setActionError(null);
            store.selectLayerForEditing(layerId);
          }}
          onPushLayer={(layerId) => store.pushLayer(layerId)}
          onRemoveLayer={(layerId) => store.removeLayer(layerId)}
          onMoveLayer={(layerId, direction) => store.moveLayer(layerId, direction)}
          onClearStack={() => store.clearStack()}
          onResetDraftTweaks={() => store.resetDraftTweaks()}
          onDeleteLayer={handleDeleteLayer}
        />

        {/* Center Column: Cross-Layer Overrides Bar + 4 Content Tabs (Merged Overview or Single Layer) */}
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
                onSelectOverride={(item) => {
                  if (
                    item.isDraftWinner ||
                    !state.catalog.some((layer) => layer.id === item.winningLayerId)
                  ) {
                    store.selectFoldedView(item.primitive);
                  } else {
                    store.selectLayerForEditing(item.winningLayerId, { tab: item.primitive });
                  }
                }}
              />
              <FoldedPrimitivesView
                activeTab={state.activePrimitiveTab}
                onTabChange={(tab) => store.setActivePrimitiveTab(tab)}
                folded={state.folded}
                draftTweak={state.draftTweak}
                removedSections={state.removedSections}
                removedTriggers={state.removedTriggers}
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

        {/* Right Column (T Axis): Runtime 3-Lane Projection, Compiled Tier 0 & Trigger Probe Lab */}
        <RuntimeProjectionPane
          folded={activePreviewFolded}
          estimatedPrefixTokens={state.estimatedPrefixTokens}
          {...(state.hostCompiledTier0 !== undefined
            ? { hostCompiledTier0: state.hostCompiledTier0 }
            : {})}
          targetLabel={runtimeTargetLabel}
        />
      </div>
    </div>
  );
}
