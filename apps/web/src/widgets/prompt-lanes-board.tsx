import { useLocalization } from '@fluent/react';
import {
  assertNever,
  BUILTIN_CAPABILITY_IDS,
  type LayerId,
  type PromptLayerDef,
  readCastCapability,
  readOpeningsCapability,
  type SessionId,
} from '@virtualism/shared';
import {
  Anchor,
  Cpu,
  Database,
  FileCode2,
  FlaskConical,
  LayoutGrid,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../shared/i18n.ts';
import {
  Badge,
  Button,
  CollapsiblePanel,
  Input,
  Separator,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  useTavernShell,
} from '../shared/ui.ts';
import {
  createLayerAlgebraStore,
  type LayerAlgebraWorkbenchStore,
} from './prompt-lanes-board/model/layer-algebra-store.ts';
import { CompiledPrefixPreview } from './prompt-lanes-board/ui/compiled-prefix-preview.tsx';
import { LaneColumn } from './prompt-lanes-board/ui/lane-column.tsx';
import { ProvenanceBadge } from './prompt-lanes-board/ui/provenance-badge.tsx';
import {
  RecipeSaveDialog,
  type RecipeSaveRequest,
} from './prompt-lanes-board/ui/recipe-save-dialog.tsx';
import { SectionCard } from './prompt-lanes-board/ui/section-card.tsx';
import { StackWorkbenchPane } from './prompt-lanes-board/ui/stack-workbench-pane.tsx';
import { StudioHeaderBar } from './prompt-lanes-board/ui/studio-header-bar.tsx';
import { TriggerCard } from './prompt-lanes-board/ui/trigger-card.tsx';
import { TriggerProbePanel } from './prompt-lanes-board/ui/trigger-probe-panel.tsx';

export {
  createLayerAlgebraStore,
  DRAFT_TWEAK_LAYER_ID,
  type DraftTweakState,
  deriveLayerSlugId,
  type EditingRecipeMeta,
  estimateFoldedPrefixTokens,
  type LayerAlgebraWorkbenchState,
  type LayerAlgebraWorkbenchStore,
  type LayerFoldError,
  type SaveRecipeInput,
  type SaveTweakLayerInput,
  TIER0_DYNAMIC_MACRO_REGEX,
  type Tier0GateResult,
  type Tier0GateViolation,
  validateTier0Eligibility,
} from './prompt-lanes-board/model/layer-algebra-store.ts';

export interface PromptLanesBoardWidgetProps {
  readonly layers: readonly PromptLayerDef[];
  readonly initialEntryStack?: readonly LayerId[];
  readonly initialRecipeId?: LayerId;
  readonly algebraStore?: LayerAlgebraWorkbenchStore;
  readonly onSavedLayer?: (layer: PromptLayerDef) => void;
  readonly onDeletedLayer?: (layerId: LayerId) => void;
  readonly onLaunchSession?: (sessionId: SessionId) => void;
}

type StudioStageTab = 'overview' | 'probe' | 'compiled';

const CAPABILITY_CONTROLS = [
  {
    id: BUILTIN_CAPABILITY_IDS.dramaXml,
    labelKey: 'lanes-cap-drama-xml-label',
    descKey: 'lanes-cap-drama-xml-desc',
  },
  {
    id: BUILTIN_CAPABILITY_IDS.mechanics,
    labelKey: 'lanes-cap-mechanics-label',
    descKey: 'lanes-cap-mechanics-desc',
  },
  {
    id: BUILTIN_CAPABILITY_IDS.a2ui,
    labelKey: 'lanes-cap-a2ui-label',
    descKey: 'lanes-cap-a2ui-desc',
  },
  {
    id: BUILTIN_CAPABILITY_IDS.multiActor,
    labelKey: 'lanes-cap-multi-actor-label',
    descKey: 'lanes-cap-multi-actor-desc',
  },
] as const;

export function PromptLanesBoardWidget({
  layers,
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

  const [activeTab, setActiveTab] = useState<StudioStageTab>('overview');
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [savingRecipe, setSavingRecipe] = useState(false);
  const [saveDialogError, setSaveDialogError] = useState<string | null>(null);
  const [deletingLayerId, setDeletingLayerId] = useState<LayerId | null>(null);
  const [launchingSession, setLaunchingSession] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [addingSection, setAddingSection] = useState(false);
  const [newSectionId, setNewSectionId] = useState('');
  const [newSectionTitle, setNewSectionTitle] = useState('');
  const [newSectionContent, setNewSectionContent] = useState('');

  const [addingTrigger, setAddingTrigger] = useState(false);
  const [newTriggerId, setNewTriggerId] = useState('');
  const [newTriggerAnchors, setNewTriggerAnchors] = useState('');
  const [newTriggerCue, setNewTriggerCue] = useState('');
  const [newTriggerGuard, setNewTriggerGuard] = useState('');
  const [newTriggerContent, setNewTriggerContent] = useState('');

  const appliedNavTargetRef = useRef<string>('');
  const navTargetKey =
    initialRecipeId !== undefined
      ? `recipe:${initialRecipeId}`
      : initialEntryStack !== undefined
        ? `stack:${initialEntryStack.join(',')}`
        : '';

  useEffect(() => {
    if (layers.length === 0) {
      store.loadCatalog(layers);
      return;
    }

    if (navTargetKey.length > 0 && appliedNavTargetRef.current !== navTargetKey) {
      if (initialRecipeId !== undefined) {
        store.loadCatalog(layers);
        if (store.loadRecipeForEditing(initialRecipeId)) {
          appliedNavTargetRef.current = navTargetKey;
        }
        return;
      }
      if (initialEntryStack !== undefined) {
        store.loadCatalog(layers, initialEntryStack);
        appliedNavTargetRef.current = navTargetKey;
        return;
      }
    }

    store.loadCatalog(layers);
  }, [layers, initialEntryStack, initialRecipeId, navTargetKey, store]);

  // Asynchronously reconcile host-computed Tier 0 compiled prefix & token estimate via `layers/previewStack`.
  const entryKey = state.entryLayerIds.join('|');
  const draftSignature = useMemo(() => JSON.stringify(state.draftTweak), [state.draftTweak]);

  useEffect(() => {
    if (state.entryLayerIds.length === 0 && !state.hasDraftChanges) {
      store.applyHostPreview(0, '');
      return;
    }
    const controller = new AbortController();
    const draftLayer = store.buildDraftTopLayer();

    void (async () => {
      const res = await rpc.call(
        'layers/previewStack',
        {
          entryLayerIds: [...state.entryLayerIds],
          ...(draftLayer !== undefined ? { draftTopLayer: draftLayer } : {}),
        },
        controller.signal,
      );
      if (!controller.signal.aborted && res.ok) {
        store.applyHostPreview(res.value.estimatedPrefixTokens, res.value.compiledTier0);
      }
    })();

    return () => {
      controller.abort();
    };
  }, [entryKey, draftSignature, state.entryLayerIds, state.hasDraftChanges, rpc, store]);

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

  const handleDeleteRecipe = async (recipe: PromptLayerDef): Promise<void> => {
    setActionError(null);
    setStatusNotice(null);
    setDeletingLayerId(recipe.id);
    try {
      const res = await rpc.call('layers/delete', { layerId: recipe.id });
      if (res.ok) {
        store.removeCatalogLayer(recipe.id);
        setStatusNotice(
          formatFluentMessage(l10n, 'lanes-recipe-deleted-notice', { title: recipe.title }),
        );
        onDeletedLayer?.(recipe.id);
      } else {
        setActionError(res.error.message);
      }
    } finally {
      setDeletingLayerId(null);
    }
  };

  const foldedOpenings = readOpeningsCapability(state.folded.capabilities);

  const handleStartSessionFromStack = async (): Promise<void> => {
    setActionError(null);
    setLaunchingSession(true);
    try {
      const firstOpeningId = foldedOpenings[0]?.id;
      const useCleanRecipe = state.editingRecipe !== undefined && !state.isEditingRecipeDirty;
      const draftTopLayer = useCleanRecipe ? undefined : store.buildDraftTopLayer();
      const entryLayerIds = useCleanRecipe ? [state.editingRecipe.id] : [...state.entryLayerIds];

      const res = await rpc.call('sessions/createFromLayers', {
        entryLayerIds,
        ...(draftTopLayer !== undefined ? { draftTopLayer } : {}),
        ...(firstOpeningId !== undefined ? { openingId: firstOpeningId } : {}),
      });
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

  if (layers.length === 0) {
    return (
      <div className="rounded-xl border border-border-subtle bg-surface-panel p-6 text-center text-sm text-fg-muted">
        {formatFluentMessage(l10n, 'lanes-board-no-layers')}
      </div>
    );
  }

  const stateFields = state.folded.stateContract?.fields ?? {};
  const stateFieldEntries = Object.entries(stateFields);
  const actorProfiles = Object.values(readCastCapability(state.folded.capabilities).actors);
  const effectiveLayerCount = state.linearizedLayers.length + (state.hasDraftChanges ? 1 : 0);
  const existingLayerIds = state.catalog.map((item) => item.id);

  return (
    <div className="flex flex-col gap-4" data-layer-algebra-workbench="true">
      <StudioHeaderBar
        {...(state.editingRecipe !== undefined ? { editingRecipe: state.editingRecipe } : {})}
        isEditingRecipeDirty={state.isEditingRecipeDirty}
        effectiveLayerCount={effectiveLayerCount}
        estimatedPrefixTokens={state.estimatedPrefixTokens}
        activeToolCount={state.folded.activeToolNames.length}
        hasDraftChanges={state.hasDraftChanges}
        canSaveRecipe={state.canSaveRecipe}
        launchingSession={launchingSession}
        onDetachRecipe={() => store.detachEditingRecipe()}
        onOpenSaveDialog={() => {
          setSaveDialogError(null);
          setSaveDialogOpen(true);
        }}
        onStartSession={handleStartSessionFromStack}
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

      {/* Two-Pane Master-Detail Studio Workbench */}
      <div className="grid items-start gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
        {/* Left Pane: Saved Recipes, Active Stack, Layer Catalog */}
        <StackWorkbenchPane
          catalog={state.catalog}
          entryLayerIds={state.entryLayerIds}
          includedBy={state.includedBy}
          linearizedLayers={state.linearizedLayers}
          hasDraftChanges={state.hasDraftChanges}
          {...(state.editingRecipe !== undefined ? { editingRecipe: state.editingRecipe } : {})}
          isEditingRecipeDirty={state.isEditingRecipeDirty}
          deletingLayerId={deletingLayerId}
          onLoadRecipe={(recipeId) => {
            setStatusNotice(null);
            setActionError(null);
            store.loadRecipeForEditing(recipeId);
          }}
          onDeleteRecipe={handleDeleteRecipe}
          onPushLayer={(layerId) => store.pushLayer(layerId)}
          onRemoveLayer={(layerId) => store.removeLayer(layerId)}
          onMoveLayer={(layerId, direction) => store.moveLayer(layerId, direction)}
          onClearStack={() => store.clearStack()}
          onResetDraftTweaks={() => store.resetDraftTweaks()}
        />

        {/* Right Pane: Prompt Observability & Tuning Stage */}
        <section data-composer-detail-stage="true" className="min-w-0">
          <Tabs
            value={activeTab}
            onValueChange={(next) => {
              if (next === 'overview' || next === 'probe' || next === 'compiled') {
                setActiveTab(next);
              }
            }}
          >
            <TabsList className="w-full justify-start overflow-x-auto">
              <TabsTrigger value="overview">
                <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-tab-overview')}</span>
              </TabsTrigger>
              <TabsTrigger value="probe">
                <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-tab-probe')}</span>
                {state.folded.triggers.length > 0 && (
                  <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                    {state.folded.triggers.length}
                  </Badge>
                )}
              </TabsTrigger>
              <TabsTrigger value="compiled">
                <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-tab-compiled')}</span>
                {state.estimatedPrefixTokens > 0 && (
                  <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                    {formatFluentMessage(l10n, 'lanes-prefix-tokens-badge', {
                      tokens: state.estimatedPrefixTokens,
                    })}
                  </Badge>
                )}
              </TabsTrigger>
            </TabsList>

            {/* Tab 1: Three-Lane Overview */}
            <TabsContent value="overview">
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {/* Lane 0: Static Prefix Sections with Provenance Lineage */}
                <LaneColumn
                  laneKey="tier0"
                  title={formatFluentMessage(l10n, 'lanes-tier0-heading')}
                  description={formatFluentMessage(l10n, 'lanes-tier0-hint')}
                  icon={<Anchor className="h-4 w-4 text-lane-pinned" aria-hidden="true" />}
                  accentClassName="border-t-lane-pinned"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                    <Badge variant="muted">
                      {formatFluentMessage(l10n, 'lanes-tier0-section-count', {
                        count: state.folded.sections.length,
                      })}
                    </Badge>
                    <Badge variant="accent" className="font-mono">
                      {formatFluentMessage(l10n, 'lanes-prefix-tokens-badge', {
                        tokens: state.estimatedPrefixTokens,
                      })}
                    </Badge>
                  </div>

                  {state.folded.sections.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border-strong bg-surface-canvas/60 p-4 text-center text-xs text-fg-muted">
                      {formatFluentMessage(l10n, 'lanes-tier0-empty')}
                    </p>
                  ) : (
                    state.folded.sections.map((section) => {
                      const prov = state.folded.provenance.sections[section.id];
                      return (
                        <SectionCard
                          key={section.id}
                          section={section}
                          {...(prov !== undefined ? { provenance: prov } : {})}
                          onSavePatch={(sectionId, patch) =>
                            store.upsertSectionPatch(sectionId, patch)
                          }
                          onSuppress={(sectionId) => store.suppressSection(sectionId)}
                        />
                      );
                    })
                  )}

                  {state.removedSections.length > 0 && (
                    <CollapsiblePanel
                      title={formatFluentMessage(l10n, 'lanes-removed-sections-heading', {
                        count: state.removedSections.length,
                      })}
                      defaultOpen={false}
                    >
                      <ul className="space-y-1.5">
                        {state.removedSections.map((entry) => (
                          <li
                            key={entry.key}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface-canvas px-2.5 py-1.5 text-xs"
                          >
                            <div className="space-y-1">
                              <span className="font-mono text-fg-muted line-through">
                                {entry.key}
                              </span>
                              <div>
                                <ProvenanceBadge entry={entry} />
                              </div>
                            </div>
                            {Object.hasOwn(state.draftTweak.sections, entry.key) && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-6 px-2"
                                onClick={() => store.restoreSection(entry.key)}
                              >
                                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                                <span>{formatFluentMessage(l10n, 'lanes-action-restore')}</span>
                              </Button>
                            )}
                          </li>
                        ))}
                      </ul>
                    </CollapsiblePanel>
                  )}

                  {addingSection ? (
                    <div className="space-y-2 rounded-lg border border-border-strong bg-surface-canvas p-3">
                      <Input
                        value={newSectionId}
                        onChange={(event) => setNewSectionId(event.target.value)}
                        placeholder={formatFluentAttribute(
                          l10n,
                          'lanes-tier0-block-id',
                          'placeholder',
                        )}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-tier0-block-id',
                          'aria-label',
                        )}
                      />
                      <Input
                        value={newSectionTitle}
                        onChange={(event) => setNewSectionTitle(event.target.value)}
                        placeholder={formatFluentAttribute(
                          l10n,
                          'lanes-tier0-block-title',
                          'placeholder',
                        )}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-tier0-block-title',
                          'aria-label',
                        )}
                      />
                      <Textarea
                        value={newSectionContent}
                        onChange={(event) => setNewSectionContent(event.target.value)}
                        placeholder={formatFluentAttribute(
                          l10n,
                          'lanes-tier0-block-content',
                          'placeholder',
                        )}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-tier0-block-content',
                          'aria-label',
                        )}
                        rows={3}
                      />
                      <div className="flex justify-end gap-1.5">
                        <Button variant="ghost" size="sm" onClick={() => setAddingSection(false)}>
                          {formatFluentMessage(l10n, 'common-action-cancel')}
                        </Button>
                        <Button
                          variant="default"
                          size="sm"
                          disabled={
                            newSectionId.trim().length === 0 ||
                            newSectionContent.trim().length === 0
                          }
                          onClick={() => {
                            const ok = store.upsertSectionPatch(newSectionId.trim(), {
                              ...(newSectionTitle.trim().length > 0
                                ? { title: newSectionTitle.trim() }
                                : {}),
                              mode: 'replace',
                              content: newSectionContent,
                            });
                            if (ok) {
                              setNewSectionId('');
                              setNewSectionTitle('');
                              setNewSectionContent('');
                              setAddingSection(false);
                            }
                          }}
                        >
                          {formatFluentMessage(l10n, 'common-action-save')}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button variant="secondary" size="sm" onClick={() => setAddingSection(true)}>
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{formatFluentMessage(l10n, 'lanes-tier0-add-block')}</span>
                    </Button>
                  )}
                </LaneColumn>

                {/* Lane 1: Session Capabilities, Emergent Tools, Openings & Actors */}
                <LaneColumn
                  laneKey="tier1"
                  title={formatFluentMessage(l10n, 'lanes-lane1-heading')}
                  description={formatFluentMessage(l10n, 'lanes-lane1-hint')}
                  icon={<Cpu className="h-4 w-4 text-lane-ledger" aria-hidden="true" />}
                  accentClassName="border-t-lane-ledger"
                >
                  <div className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas p-3">
                    <div className="flex items-center justify-between gap-2 text-xs font-semibold text-fg-primary">
                      <span>{formatFluentMessage(l10n, 'lanes-cap-section-title')}</span>
                      <Badge variant="muted">
                        {formatFluentMessage(l10n, 'lanes-cap-active-count', {
                          count: Object.keys(state.folded.capabilities).length,
                        })}
                      </Badge>
                    </div>

                    <div className="space-y-2">
                      {CAPABILITY_CONTROLS.map((cap) => {
                        const enabled = Object.hasOwn(state.folded.capabilities, cap.id);
                        const prov = state.folded.provenance.capabilities[cap.id];
                        return (
                          <div
                            key={cap.id}
                            data-capability-row={cap.id}
                            className="space-y-1 rounded-md border border-border-subtle bg-surface-panel/70 p-2.5 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-medium text-fg-primary">
                                  {formatFluentMessage(l10n, cap.labelKey)}
                                </div>
                                <p className="text-[11px] text-fg-muted">
                                  {formatFluentMessage(l10n, cap.descKey)}
                                </p>
                              </div>
                              <Switch
                                checked={enabled}
                                aria-label={formatFluentMessage(l10n, cap.labelKey)}
                                onCheckedChange={(checked) =>
                                  store.toggleCapability(cap.id, checked)
                                }
                              />
                            </div>
                            {prov !== undefined && <ProvenanceBadge entry={prov} />}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div
                    data-emergent-tools="true"
                    className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas p-3 text-xs"
                  >
                    <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
                      <Wrench className="h-3.5 w-3.5 text-lane-ledger" aria-hidden="true" />
                      <span>{formatFluentMessage(l10n, 'lanes-tools-heading')}</span>
                    </div>

                    {state.folded.activeToolNames.length === 0 ? (
                      <div className="space-y-1.5 rounded-md border border-status-success/40 bg-status-success/10 p-2.5">
                        <Badge variant="success">
                          {formatFluentMessage(l10n, 'lanes-tools-zero-badge')}
                        </Badge>
                        <p className="text-[11px] text-fg-secondary">
                          {formatFluentMessage(l10n, 'lanes-tools-zero-desc')}
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap gap-1.5">
                          {state.folded.activeToolNames.map((toolName) => (
                            <Badge key={toolName} variant="accent" className="font-mono">
                              {toolName}
                            </Badge>
                          ))}
                        </div>
                        <p className="text-[11px] text-fg-muted">
                          {formatFluentMessage(l10n, 'lanes-tools-active-desc', {
                            count: state.folded.activeToolNames.length,
                          })}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas p-3 text-xs">
                    <div className="flex items-center justify-between gap-2 font-semibold text-fg-primary">
                      <span>{formatFluentMessage(l10n, 'lanes-openings-heading')}</span>
                      <Badge variant="muted">{foldedOpenings.length}</Badge>
                    </div>
                    {foldedOpenings.length === 0 ? (
                      <p className="text-[11px] text-fg-muted">
                        {formatFluentMessage(l10n, 'lanes-openings-empty')}
                      </p>
                    ) : (
                      <ul className="space-y-1.5">
                        {foldedOpenings.map((opening) => (
                          <li
                            key={opening.id}
                            className="rounded-md border border-border-subtle bg-surface-panel px-2.5 py-2"
                          >
                            <div className="font-medium text-fg-primary">{opening.title}</div>
                            <p className="line-clamp-2 text-[11px] text-fg-muted">
                              {opening.segments.map((seg) => seg.markdown).join(' ')}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {actorProfiles.length > 0 && (
                    <div className="space-y-1.5 rounded-lg border border-border-subtle bg-surface-canvas p-3 text-xs">
                      <div className="font-semibold text-fg-primary">
                        {formatFluentMessage(l10n, 'lanes-actors-heading', {
                          count: actorProfiles.length,
                        })}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {actorProfiles.map((actor) => (
                          <Badge key={actor.id} variant="muted">
                            {actor.name}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}
                </LaneColumn>

                {/* Lane 2: Ephemeral Triggers & Homomorphic State */}
                <LaneColumn
                  laneKey="tier2"
                  title={formatFluentMessage(l10n, 'lanes-tier2-heading')}
                  description={formatFluentMessage(l10n, 'lanes-tier2-hint')}
                  icon={<Sparkles className="h-4 w-4 text-lane-ephemeral" aria-hidden="true" />}
                  accentClassName="border-t-lane-ephemeral"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-fg-secondary">
                      {formatFluentMessage(l10n, 'lanes-triggers-section', {
                        count: state.folded.triggers.length,
                      })}
                    </span>
                    {state.folded.triggers.length > 0 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => setActiveTab('probe')}
                      >
                        <FlaskConical className="h-3 w-3 text-lane-ephemeral" aria-hidden="true" />
                        <span>{formatFluentMessage(l10n, 'lanes-tier2-open-probe-btn')}</span>
                      </Button>
                    )}
                  </div>

                  {state.folded.triggers.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border-strong bg-surface-canvas/60 p-3 text-center text-xs text-fg-muted">
                      {formatFluentMessage(l10n, 'lanes-triggers-empty')}
                    </p>
                  ) : (
                    state.folded.triggers.map((trigger) => {
                      const prov = state.folded.provenance.triggers[trigger.id];
                      return (
                        <TriggerCard
                          key={trigger.id}
                          trigger={trigger}
                          {...(prov !== undefined ? { provenance: prov } : {})}
                          onSavePatch={(triggerId, patch) =>
                            store.upsertTriggerPatch(triggerId, patch)
                          }
                          onSuppress={(triggerId) => store.suppressTrigger(triggerId)}
                        />
                      );
                    })
                  )}

                  {state.removedTriggers.length > 0 && (
                    <CollapsiblePanel
                      title={formatFluentMessage(l10n, 'lanes-removed-triggers-heading', {
                        count: state.removedTriggers.length,
                      })}
                      defaultOpen={false}
                    >
                      <ul className="space-y-1.5">
                        {state.removedTriggers.map((entry) => (
                          <li
                            key={entry.key}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface-canvas px-2.5 py-1.5 text-xs"
                          >
                            <span className="font-mono text-fg-muted line-through">
                              {entry.key}
                            </span>
                            {Object.hasOwn(state.draftTweak.triggers, entry.key) && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-6 px-2"
                                onClick={() => store.restoreTrigger(entry.key)}
                              >
                                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                                <span>{formatFluentMessage(l10n, 'lanes-action-restore')}</span>
                              </Button>
                            )}
                          </li>
                        ))}
                      </ul>
                    </CollapsiblePanel>
                  )}

                  {addingTrigger ? (
                    <div className="space-y-2 rounded-lg border border-border-strong bg-surface-canvas p-3 text-xs">
                      <Input
                        value={newTriggerId}
                        onChange={(event) => setNewTriggerId(event.target.value)}
                        placeholder={formatFluentAttribute(
                          l10n,
                          'lanes-trigger-id-input',
                          'placeholder',
                        )}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-trigger-id-input',
                          'aria-label',
                        )}
                      />
                      <Input
                        value={newTriggerAnchors}
                        onChange={(event) => setNewTriggerAnchors(event.target.value)}
                        placeholder={formatFluentAttribute(
                          l10n,
                          'lanes-trigger-anchors-input',
                          'placeholder',
                        )}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-trigger-anchors-input',
                          'aria-label',
                        )}
                      />
                      <Input
                        value={newTriggerCue}
                        onChange={(event) => setNewTriggerCue(event.target.value)}
                        placeholder={formatFluentAttribute(
                          l10n,
                          'lanes-trigger-cue-input',
                          'placeholder',
                        )}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-trigger-cue-input',
                          'aria-label',
                        )}
                      />
                      <Input
                        value={newTriggerGuard}
                        onChange={(event) => setNewTriggerGuard(event.target.value)}
                        placeholder={formatFluentAttribute(
                          l10n,
                          'lanes-trigger-guard-input',
                          'placeholder',
                        )}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-trigger-guard-input',
                          'aria-label',
                        )}
                      />
                      <Textarea
                        value={newTriggerContent}
                        onChange={(event) => setNewTriggerContent(event.target.value)}
                        placeholder={formatFluentAttribute(
                          l10n,
                          'lanes-trigger-content-input',
                          'placeholder',
                        )}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-trigger-content-input',
                          'aria-label',
                        )}
                        rows={3}
                      />
                      <div className="flex justify-end gap-1.5">
                        <Button variant="ghost" size="sm" onClick={() => setAddingTrigger(false)}>
                          {formatFluentMessage(l10n, 'common-action-cancel')}
                        </Button>
                        <Button
                          variant="default"
                          size="sm"
                          disabled={
                            newTriggerId.trim().length === 0 ||
                            newTriggerContent.trim().length === 0
                          }
                          onClick={() => {
                            const anchors = newTriggerAnchors
                              .split(',')
                              .map((s) => s.trim())
                              .filter((s) => s.length > 0);
                            const cue = newTriggerCue.trim();
                            const guard = newTriggerGuard.trim();
                            store.upsertTriggerPatch(newTriggerId.trim(), {
                              content: newTriggerContent,
                              ...(anchors.length > 0 ? { anchors } : {}),
                              ...(cue.length > 0 ? { cue } : {}),
                              ...(guard.length > 0 ? { guard } : {}),
                            });
                            setNewTriggerId('');
                            setNewTriggerAnchors('');
                            setNewTriggerCue('');
                            setNewTriggerGuard('');
                            setNewTriggerContent('');
                            setAddingTrigger(false);
                          }}
                        >
                          {formatFluentMessage(l10n, 'common-action-save')}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button variant="secondary" size="sm" onClick={() => setAddingTrigger(true)}>
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{formatFluentMessage(l10n, 'lanes-triggers-add')}</span>
                    </Button>
                  )}

                  <Separator className="my-0.5" />

                  <div className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas p-3 text-xs">
                    <div className="flex items-center justify-between gap-2 font-semibold text-fg-primary">
                      <div className="flex items-center gap-1.5">
                        <Database className="h-3.5 w-3.5 text-lane-ephemeral" aria-hidden="true" />
                        <span>{formatFluentMessage(l10n, 'lanes-state-section-title')}</span>
                      </div>
                      <Badge variant={state.folded.hasStateTracking ? 'accent' : 'muted'}>
                        {state.folded.hasStateTracking
                          ? formatFluentMessage(l10n, 'lanes-state-fields-count', {
                              count: stateFieldEntries.length,
                            })
                          : formatFluentMessage(l10n, 'lanes-state-zero-badge')}
                      </Badge>
                    </div>

                    {stateFieldEntries.length === 0 ? (
                      <p className="text-[11px] text-fg-muted">
                        {formatFluentMessage(l10n, 'lanes-state-zero-desc')}
                      </p>
                    ) : (
                      <ul className="space-y-1.5">
                        {stateFieldEntries.map(([fieldKey, schema]) => {
                          const prov = state.folded.provenance.stateFields[fieldKey];
                          const isSecret = schema.visibility === 'secret';
                          return (
                            <li
                              key={fieldKey}
                              className="space-y-1 rounded-md border border-border-subtle bg-surface-panel px-2.5 py-1.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <span className="font-mono font-semibold text-fg-primary">
                                  {fieldKey}
                                </span>
                                <div className="flex items-center gap-1">
                                  <Badge variant="muted" className="font-mono text-[10px]">
                                    {schema.kind}
                                  </Badge>
                                  <Badge variant={isSecret ? 'warning' : 'success'}>
                                    {formatFluentMessage(
                                      l10n,
                                      isSecret
                                        ? 'lanes-state-visibility-secret'
                                        : 'lanes-state-visibility-public',
                                    )}
                                  </Badge>
                                </div>
                              </div>
                              {prov !== undefined && <ProvenanceBadge entry={prov} />}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </LaneColumn>
              </div>
            </TabsContent>

            {/* Tab 2: Spacious Full-Width Trigger Probe Lab */}
            <TabsContent value="probe">
              <TriggerProbePanel
                triggers={state.folded.triggers}
                initialWorldState={state.folded.initialWorldState}
              />
            </TabsContent>

            {/* Tab 3: Compiled Tier 0 Prefix Preview */}
            <TabsContent value="compiled">
              <CompiledPrefixPreview
                {...(state.hostCompiledTier0 !== undefined
                  ? { hostCompiledTier0: state.hostCompiledTier0 }
                  : {})}
                fallbackSections={state.folded.sections}
                estimatedPrefixTokens={state.estimatedPrefixTokens}
              />
            </TabsContent>
          </Tabs>
        </section>
      </div>
    </div>
  );
}
