import { useLocalization } from '@fluent/react';
import {
  BUILTIN_CAPABILITY_IDS,
  type CharacterDef,
  type LayerId,
  type OverlayPatchDef,
  type PromptLayerDef,
  parseLayerId,
  type ScenarioDef,
  type SessionId,
  type WorldDef,
} from '@virtualism/shared';
import {
  Anchor,
  Cpu,
  Database,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../shared/i18n.ts';
import {
  Badge,
  Button,
  CollapsiblePanel,
  Input,
  Separator,
  Switch,
  Textarea,
  useTavernShell,
} from '../shared/ui.ts';
import type {
  LedgerPreviewSummary,
  PromptLanesBoardStore,
} from './prompt-lanes-board/model/board-store.ts';
import {
  createLayerAlgebraStore,
  DRAFT_TWEAK_LAYER_ID,
  type LayerAlgebraWorkbenchStore,
  synthesizeLayersFromLegacyAssets,
} from './prompt-lanes-board/model/layer-algebra-store.ts';
import { LaneColumn } from './prompt-lanes-board/ui/lane-column.tsx';
import { LayerStackBar } from './prompt-lanes-board/ui/layer-stack-bar.tsx';
import { ProvenanceBadge } from './prompt-lanes-board/ui/provenance-badge.tsx';
import { SectionCard } from './prompt-lanes-board/ui/section-card.tsx';
import { TriggerCard } from './prompt-lanes-board/ui/trigger-card.tsx';
import { TriggerProbePanel } from './prompt-lanes-board/ui/trigger-probe-panel.tsx';

export {
  createPromptLanesBoardStore,
  type LedgerPreviewSummary,
  type PromptLanesBoardState,
  type PromptLanesBoardStore,
  TIER0_DYNAMIC_MACRO_REGEX,
  type Tier0GateResult,
  type Tier0GateViolation,
  validateTier0Eligibility,
} from './prompt-lanes-board/model/board-store.ts';
export {
  createLayerAlgebraStore,
  DRAFT_TWEAK_LAYER_ID,
  type DraftTweakState,
  estimateFoldedPrefixTokens,
  type LayerAlgebraWorkbenchState,
  type LayerAlgebraWorkbenchStore,
  type LayerFoldError,
  type LegacyAssetsLiftingInput,
  type SaveTweakLayerInput,
  synthesizeLayersFromLegacyAssets,
} from './prompt-lanes-board/model/layer-algebra-store.ts';

export interface PromptLanesBoardWidgetProps {
  readonly layers?: readonly PromptLayerDef[];
  readonly worlds?: readonly WorldDef[];
  readonly characters?: readonly CharacterDef[];
  readonly scenarios?: readonly ScenarioDef[];
  readonly overlays?: readonly OverlayPatchDef[];
  readonly initialBaseLayerId?: LayerId;
  readonly ledger?: Readonly<LedgerPreviewSummary>;
  readonly store?: PromptLanesBoardStore;
  readonly algebraStore?: LayerAlgebraWorkbenchStore;
  readonly onSavedLayer?: (layer: PromptLayerDef) => void;
  readonly onSavedOverlay?: () => void;
  readonly onLaunchSession?: (sessionId: SessionId) => void;
}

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
  layers = [],
  worlds = [],
  characters = [],
  scenarios = [],
  overlays = [],
  initialBaseLayerId,
  algebraStore: externalAlgebraStore,
  onSavedLayer,
  onSavedOverlay,
  onLaunchSession,
}: PromptLanesBoardWidgetProps) {
  const { l10n } = useLocalization();
  const { rpc, setActiveSessionId, setActivePanel } = useTavernShell();
  const store = useMemo(
    () => externalAlgebraStore ?? createLayerAlgebraStore(),
    [externalAlgebraStore],
  );
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  const effectiveCatalog = useMemo<readonly PromptLayerDef[]>(() => {
    if (layers.length > 0) {
      return layers;
    }
    return synthesizeLayersFromLegacyAssets({ worlds, characters, scenarios, overlays });
  }, [layers, worlds, characters, scenarios, overlays]);

  const [savingTweak, setSavingTweak] = useState(false);
  const [launchingSession, setLaunchingSession] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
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

  useEffect(() => {
    store.loadCatalog(effectiveCatalog, initialBaseLayerId);
  }, [effectiveCatalog, initialBaseLayerId, store]);

  // Asynchronously reconcile host-computed Tier 0 token count via `layers/previewStack` when available.
  const entryKey = state.entryLayerIds.join('|');
  const draftSignature = useMemo(() => JSON.stringify(state.draftTweak), [state.draftTweak]);

  useEffect(() => {
    if (state.entryLayerIds.length === 0) {
      return;
    }
    const controller = new AbortController();
    const draftLayer = state.hasDraftChanges
      ? store.buildTweakLayerDef({
          id: DRAFT_TWEAK_LAYER_ID,
          title: 'Canvas Draft',
        })
      : undefined;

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

  const handleSaveTweakLayer = async (rawId: string, rawTitle: string): Promise<void> => {
    setActionError(null);
    setSavedNotice(null);

    let parsedId: LayerId;
    try {
      parsedId = parseLayerId(rawId);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause));
      return;
    }

    const tweakLayer = store.buildTweakLayerDef({
      id: parsedId,
      title: rawTitle.trim() || parsedId,
    });
    if (tweakLayer === undefined) {
      return;
    }

    setSavingTweak(true);
    try {
      const res = await rpc.call('layers/save', { layer: tweakLayer });
      if (res.ok) {
        const saved = res.value.layer;
        const nextCatalog = [...state.catalog.filter((item) => item.id !== saved.id), saved];
        store.loadCatalog(nextCatalog, state.baseLayerId);
        store.resetDraftTweaks();
        store.addExtraLayer(saved.id);
        setSavedNotice(saved.title);
        onSavedLayer?.(saved);
        onSavedOverlay?.();
      } else {
        setActionError(res.error.message);
      }
    } finally {
      setSavingTweak(false);
    }
  };

  const handleStartSessionFromStack = async (): Promise<void> => {
    if (state.entryLayerIds.length === 0) {
      return;
    }
    setActionError(null);
    setLaunchingSession(true);
    try {
      const firstOpeningId = state.folded.openings[0]?.id;
      const res = await rpc.call('sessions/createFromLayers', {
        entryLayerIds: [...state.entryLayerIds],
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

  if (effectiveCatalog.length === 0) {
    return (
      <div className="rounded-xl border border-border-subtle bg-surface-panel p-6 text-center text-sm text-fg-muted">
        {formatFluentMessage(l10n, 'lanes-board-no-layers')}
      </div>
    );
  }

  const stateFields = state.folded.stateContract?.fields ?? {};
  const stateFieldEntries = Object.entries(stateFields);
  const actorProfiles = Object.values(state.folded.actors);

  return (
    <div className="flex flex-col gap-4" data-layer-algebra-workbench="true">
      <LayerStackBar
        catalog={state.catalog}
        {...(state.baseLayerId !== undefined ? { baseLayerId: state.baseLayerId } : {})}
        extraLayerIds={state.extraLayerIds}
        linearizedLayers={state.linearizedLayers}
        hasDraftChanges={state.hasDraftChanges}
        savingTweak={savingTweak}
        launchingSession={launchingSession}
        onSelectBaseLayer={(layerId) => store.selectBaseLayer(layerId)}
        onAddExtraLayer={(layerId) => store.addExtraLayer(layerId)}
        onRemoveExtraLayer={(layerId) => store.removeExtraLayer(layerId)}
        onMoveExtraLayer={(layerId, direction) => store.moveExtraLayer(layerId, direction)}
        onSaveTweakLayer={handleSaveTweakLayer}
        onResetDraftTweaks={() => store.resetDraftTweaks()}
        onStartSession={handleStartSessionFromStack}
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

      {savedNotice !== null && (
        <Badge variant="success">
          {formatFluentMessage(l10n, 'lanes-tweak-saved', { title: savedNotice })}
        </Badge>
      )}
      {actionError !== null && (
        <Badge variant="danger">
          {formatFluentMessage(l10n, 'lanes-board-save-error', { message: actionError })}
        </Badge>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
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
                  onSavePatch={(sectionId, patch) => store.upsertSectionPatch(sectionId, patch)}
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
                      <span className="font-mono text-fg-muted line-through">{entry.key}</span>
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
                placeholder={formatFluentAttribute(l10n, 'lanes-tier0-block-id', 'placeholder')}
                aria-label={formatFluentAttribute(l10n, 'lanes-tier0-block-id', 'aria-label')}
              />
              <Input
                value={newSectionTitle}
                onChange={(event) => setNewSectionTitle(event.target.value)}
                placeholder={formatFluentAttribute(l10n, 'lanes-tier0-block-title', 'placeholder')}
                aria-label={formatFluentAttribute(l10n, 'lanes-tier0-block-title', 'aria-label')}
              />
              <Textarea
                value={newSectionContent}
                onChange={(event) => setNewSectionContent(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-tier0-block-content',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(l10n, 'lanes-tier0-block-content', 'aria-label')}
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
                    newSectionId.trim().length === 0 || newSectionContent.trim().length === 0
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

            <div className="space-y-2.5">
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
                        onCheckedChange={(checked) => store.toggleCapability(cap.id, checked)}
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
              <Badge variant="muted">{state.folded.openings.length}</Badge>
            </div>
            {state.folded.openings.length === 0 ? (
              <p className="text-[11px] text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-openings-empty')}
              </p>
            ) : (
              <ul className="space-y-1.5">
                {state.folded.openings.map((opening) => (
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

        {/* Lane 2: Ephemeral Triggers, Live Trigger Probe & Homomorphic State */}
        <LaneColumn
          laneKey="tier2"
          title={formatFluentMessage(l10n, 'lanes-tier2-heading')}
          description={formatFluentMessage(l10n, 'lanes-tier2-hint')}
          icon={<Sparkles className="h-4 w-4 text-lane-ephemeral" aria-hidden="true" />}
          accentClassName="border-t-lane-ephemeral"
        >
          <TriggerProbePanel
            triggers={state.folded.triggers}
            initialWorldState={state.folded.initialWorldState}
          />

          <Separator className="my-0.5" />

          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-fg-secondary">
            <span>
              {formatFluentMessage(l10n, 'lanes-triggers-section', {
                count: state.folded.triggers.length,
              })}
            </span>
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
                  onSavePatch={(triggerId, patch) => store.upsertTriggerPatch(triggerId, patch)}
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
                    <span className="font-mono text-fg-muted line-through">{entry.key}</span>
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
                placeholder={formatFluentAttribute(l10n, 'lanes-trigger-id-input', 'placeholder')}
                aria-label={formatFluentAttribute(l10n, 'lanes-trigger-id-input', 'aria-label')}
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
                placeholder={formatFluentAttribute(l10n, 'lanes-trigger-cue-input', 'placeholder')}
                aria-label={formatFluentAttribute(l10n, 'lanes-trigger-cue-input', 'aria-label')}
              />
              <Input
                value={newTriggerGuard}
                onChange={(event) => setNewTriggerGuard(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-trigger-guard-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(l10n, 'lanes-trigger-guard-input', 'aria-label')}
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
                    newTriggerId.trim().length === 0 || newTriggerContent.trim().length === 0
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
                        <span className="font-mono font-semibold text-fg-primary">{fieldKey}</span>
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
    </div>
  );
}
