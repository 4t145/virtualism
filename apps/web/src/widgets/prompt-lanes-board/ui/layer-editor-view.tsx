import { useLocalization } from '@fluent/react';
import type {
  CapabilityConfigValue,
  FoldedLayerComposition,
  JsonObject,
  LayerId,
  LayerSectionPatch,
  LayerTriggerPatch,
  PromptLayerDef,
  RemoteLayerInputLock,
  SandboxMechanicScriptDef,
  SandboxPermissionsDef,
  SandboxUiSurfaceDef,
  StateFieldSchema,
} from '@virtualism/shared';
import {
  Anchor,
  Code2,
  Database,
  Download,
  FileCode2,
  PackagePlus,
  Puzzle,
  Share2,
  Sparkles,
} from 'lucide-react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useTavernStudioState,
} from '../../../shared/ui.ts';
import type { StudioPrimitiveKey } from '../model/geometric-matrix.ts';
import { hasOwnLayerPatches } from '../model/layer-algebra-store.ts';
import type {
  CapabilityDiffEntry,
  SectionDiffEntry,
  TreeDiffResult,
  TriggerDiffEntry,
} from '../model/tree-diff.ts';
import { AdvancedSandboxEditor } from './editors/advanced-sandbox-editor.tsx';
import { CapabilitiesHostEditor } from './editors/capabilities-host-editor.tsx';
import { SectionsEditor } from './editors/sections-editor.tsx';
import { StateEditor } from './editors/state-editor.tsx';
import { TriggersEditor } from './editors/triggers-editor.tsx';

export interface LayerEditorViewProps {
  readonly layer: PromptLayerDef;
  /** True when editing an owned Project-Local Layer in-place inside a Project. */
  readonly isProjectLocal?: boolean;
  /** True when editing the root entry layer of a top-level Project (`vrecipe`). */
  readonly isProjectRoot?: boolean;
  /** Owning root project ID for project-scoped asset generation inside editors. */
  readonly projectId?: LayerId;
  readonly activeTab: StudioPrimitiveKey;
  readonly inheritedFolded: FoldedLayerComposition;
  readonly effectiveFolded: FoldedLayerComposition;
  /** Folded composition of the entire active project (used to compute `allowActorScoping`). */
  readonly projectFolded?: FoldedLayerComposition;
  readonly stateTreeDiff: TreeDiffResult;
  readonly capabilityDiffs: readonly CapabilityDiffEntry[];
  readonly sectionDiffs: Readonly<Record<string, SectionDiffEntry>>;
  readonly triggerDiffs: Readonly<Record<string, TriggerDiffEntry>>;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly onTabChange: (tab: StudioPrimitiveKey) => void;
  readonly onUpsertSection: (sectionId: string, patch: Readonly<LayerSectionPatch>) => boolean;
  readonly onMaskSection: (sectionId: string) => void;
  readonly onRemoveSectionKey: (sectionId: string) => void;
  readonly onMoveSection?: (sectionId: string, direction: 'up' | 'down') => void;
  readonly onReorderSection?: (sourceId: string, targetIndex: number) => void;
  readonly onUpsertTrigger: (triggerId: string, patch: Readonly<LayerTriggerPatch>) => void;
  readonly onMaskTrigger: (triggerId: string) => void;
  readonly onRemoveTriggerKey: (triggerId: string) => void;
  readonly onMoveTrigger?: (triggerId: string, direction: 'up' | 'down') => void;
  readonly onReorderTrigger?: (sourceId: string, targetIndex: number) => void;
  readonly onUpsertStateField: (fieldKey: string, schema: StateFieldSchema | null) => void;
  readonly onRemoveStateFieldKey: (fieldKey: string) => void;
  readonly onSetInitialStateMerge: (initialStateMerge: JsonObject | undefined) => void;
  readonly onMountCapability: (capId: string, initialValue: CapabilityConfigValue) => void;
  readonly onSetCapabilityConfig: (capId: string, value: CapabilityConfigValue) => void;
  readonly onMaskCapability: (capId: string) => void;
  readonly onRemoveCapabilityKey: (capId: string) => void;
  readonly onPromoteToRecipe?: () => void;
  readonly onUpsertScript: (scriptId: string, script: Readonly<SandboxMechanicScriptDef>) => void;
  readonly onMaskScript: (scriptId: string) => void;
  readonly onRemoveScriptKey: (scriptId: string) => void;
  readonly onUpsertTable: (tableKey: string, data: JsonObject) => void;
  readonly onMaskTable: (tableKey: string) => void;
  readonly onRemoveTableKey: (tableKey: string) => void;
  readonly onSetSandboxUi: (surface: SandboxUiSurfaceDef | null | undefined) => void;
  readonly onSetPermissions: (permissions: SandboxPermissionsDef | null | undefined) => void;
  readonly onSetRemoteInput: (layerId: LayerId, lock: RemoteLayerInputLock | undefined) => void;
  readonly onPublishLocalToLibrary?: (layerId: LayerId) => Promise<void>;
  readonly onSaveLocalAsModule?: (layerId: LayerId) => void;
  readonly onSaveSelfAsModule?: () => void;
  readonly onExportLocalLayer?: (layerId: LayerId) => Promise<void>;
  readonly onOpenFullFrontendPreview?: (surface: SandboxUiSurfaceDef) => void;
  readonly sandboxUiSourceLayerId?: LayerId;
  readonly onReferenceInAiChat?: (mention: string) => void;
}

function isStudioPrimitiveKey(value: string): value is StudioPrimitiveKey {
  return (
    value === 'sections' ||
    value === 'triggers' ||
    value === 'state' ||
    value === 'scripts' ||
    value === 'capabilities'
  );
}

/**
 * 100% Domain-Agnostic Layer Authoring Surface (`focus.kind === 'self' | 'local-layer'`).
 * Hosts the 5 universal primitive tabs (`提示词 | 触发词 | 状态与数据 | 脚本与界面 | 扩展能力`),
 * dynamically delegating secondary capabilities to `ctx.tavernStudio` plugins.
 */
export function LayerEditorView({
  layer,
  isProjectLocal = false,
  isProjectRoot = false,
  projectId,
  activeTab,
  inheritedFolded,
  effectiveFolded,
  projectFolded,
  stateTreeDiff,
  capabilityDiffs,
  sectionDiffs,
  triggerDiffs,
  layerTitles,
  onTabChange,
  onUpsertSection,
  onMaskSection,
  onRemoveSectionKey,
  onMoveSection,
  onReorderSection,
  onUpsertTrigger,
  onMaskTrigger,
  onRemoveTriggerKey,
  onMoveTrigger,
  onReorderTrigger,
  onUpsertStateField,
  onRemoveStateFieldKey,
  onSetInitialStateMerge,
  onMountCapability,
  onSetCapabilityConfig,
  onMaskCapability,
  onRemoveCapabilityKey,
  onPromoteToRecipe,
  onUpsertScript,
  onMaskScript,
  onRemoveScriptKey,
  onUpsertTable,
  onMaskTable,
  onRemoveTableKey,
  onSetSandboxUi,
  onSetPermissions,
  onSetRemoteInput,
  onPublishLocalToLibrary,
  onSaveLocalAsModule,
  onSaveSelfAsModule,
  onExportLocalLayer,
  onOpenFullFrontendPreview,
  sandboxUiSourceLayerId,
  onReferenceInAiChat,
}: LayerEditorViewProps) {
  const { l10n } = useLocalization();
  const { service: studioService } = useTavernStudioState();

  const scopingFolded = projectFolded ?? effectiveFolded;
  const allowActorScoping = studioService.hasActorScopingEnabled(scopingFolded.capabilities);

  const sectionCount = Object.keys(layer.sections ?? {}).length;
  const triggerCount = Object.keys(layer.triggers ?? {}).length;
  const stateCount =
    Object.keys(layer.state?.fieldsPatch ?? {}).length +
    Object.keys(layer.state?.initialStateMerge ?? {}).length +
    Object.keys(layer.tables ?? {}).length;
  const scriptsCount =
    Object.keys(layer.scripts ?? {}).length +
    (layer.sandboxUi !== undefined && layer.sandboxUi !== null ? 1 : 0);

  const visibleCapIds = new Set<string>([
    ...Object.keys(layer.capabilities ?? {}),
    ...Object.keys(inheritedFolded.capabilities),
  ]);
  const capabilityCount = visibleCapIds.size;
  const canSaveSelfAsModule = !isProjectLocal && isProjectRoot && hasOwnLayerPatches(layer);

  return (
    <div className="flex flex-col gap-3">
      {isProjectLocal && (
        <section
          data-local-layer-banner={layer.id}
          className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-accent-primary/40 bg-accent-primary/10 px-3.5 py-2.5 text-xs"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <FileCode2 className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
            <span className="font-semibold text-fg-primary">
              {formatFluentMessage(l10n, 'lanes-local-layer-banner-title', {
                title:
                  layer.title.trim() || formatFluentMessage(l10n, 'lanes-studio-untitled-layer'),
              })}
            </span>
            <Badge variant="accent" className="px-1.5 py-0 text-[10px]">
              {formatFluentMessage(l10n, 'lanes-stack-local-badge')}
            </Badge>
            <span className="text-[11px] text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-local-layer-banner-desc')}
            </span>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {onSaveLocalAsModule !== undefined && (
              <Button
                variant="default"
                size="sm"
                className="h-7 px-2.5 text-xs"
                data-save-local-as-module={layer.id}
                onClick={() => onSaveLocalAsModule(layer.id)}
              >
                <PackagePlus className="h-3 w-3" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-local-save-as-module-btn')}</span>
              </Button>
            )}
            {onPublishLocalToLibrary !== undefined && (
              <Button
                variant="secondary"
                size="sm"
                className="h-7 px-2.5 text-xs"
                data-publish-local-to-library={layer.id}
                onClick={() => {
                  void onPublishLocalToLibrary(layer.id);
                }}
              >
                <Share2 className="h-3 w-3" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-local-publish-to-library-btn')}</span>
              </Button>
            )}
            {onExportLocalLayer !== undefined && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                data-export-local-layer={layer.id}
                onClick={() => {
                  void onExportLocalLayer(layer.id);
                }}
              >
                <Download className="h-3 w-3" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-local-export-vlayer-btn')}</span>
              </Button>
            )}
          </div>
        </section>
      )}

      <section
        data-single-layer-editor={layer.id}
        data-single-layer-ownership={isProjectLocal ? 'local' : 'root'}
        className="rounded-xl border border-border-subtle bg-surface-panel p-3.5"
      >
        <Tabs
          value={activeTab}
          onValueChange={(next) => {
            if (isStudioPrimitiveKey(next)) {
              onTabChange(next);
            }
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <TabsList className="min-w-0 justify-start overflow-x-auto">
              <TabsTrigger value="sections" data-primitive-tab="sections">
                <Anchor className="h-3.5 w-3.5 text-lane-pinned" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-prim-tab-sections')}</span>
                {sectionCount > 0 && (
                  <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                    {sectionCount}
                  </Badge>
                )}
              </TabsTrigger>
              <TabsTrigger value="triggers" data-primitive-tab="triggers">
                <Sparkles className="h-3.5 w-3.5 text-lane-ephemeral" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-prim-tab-triggers')}</span>
                {triggerCount > 0 && (
                  <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                    {triggerCount}
                  </Badge>
                )}
              </TabsTrigger>
              <TabsTrigger value="state" data-primitive-tab="state">
                <Database className="h-3.5 w-3.5 text-lane-ledger" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-prim-tab-state')}</span>
                {stateCount > 0 && (
                  <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                    {stateCount}
                  </Badge>
                )}
              </TabsTrigger>
              <TabsTrigger value="scripts" data-primitive-tab="scripts">
                <Code2 className="h-3.5 w-3.5 text-fg-secondary" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-prim-tab-scripts')}</span>
                {scriptsCount > 0 && (
                  <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                    {scriptsCount}
                  </Badge>
                )}
              </TabsTrigger>
              <TabsTrigger value="capabilities" data-primitive-tab="capabilities">
                <Puzzle className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-prim-tab-capabilities')}</span>
                {capabilityCount > 0 && (
                  <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                    {capabilityCount}
                  </Badge>
                )}
              </TabsTrigger>
            </TabsList>

            {!isProjectLocal && isProjectRoot && onSaveSelfAsModule !== undefined && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 shrink-0 gap-1.5 px-2.5 text-xs"
                data-save-self-as-module="true"
                disabled={!canSaveSelfAsModule}
                title={formatFluentMessage(
                  l10n,
                  canSaveSelfAsModule
                    ? 'lanes-self-save-as-module-hint'
                    : 'lanes-self-save-as-module-empty-title',
                )}
                onClick={onSaveSelfAsModule}
              >
                <PackagePlus className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-self-save-as-module-btn')}</span>
              </Button>
            )}
          </div>

          <TabsContent value="sections" className="pt-2.5">
            <SectionsEditor
              draft={layer}
              inheritedSections={inheritedFolded.sections}
              sectionDiffs={sectionDiffs}
              allowActorScoping={allowActorScoping}
              {...(layerTitles !== undefined ? { layerTitles } : {})}
              onUpsertSection={onUpsertSection}
              onMaskSection={onMaskSection}
              onRemoveSectionKey={onRemoveSectionKey}
              {...(onMoveSection !== undefined ? { onMoveSection } : {})}
              {...(onReorderSection !== undefined ? { onReorderSection } : {})}
              {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
            />
          </TabsContent>

          <TabsContent value="triggers" className="pt-2.5">
            <TriggersEditor
              draft={layer}
              inheritedTriggers={inheritedFolded.triggers}
              triggerDiffs={triggerDiffs}
              allowActorScoping={allowActorScoping}
              {...(layerTitles !== undefined ? { layerTitles } : {})}
              onUpsertTrigger={onUpsertTrigger}
              onMaskTrigger={onMaskTrigger}
              onRemoveTriggerKey={onRemoveTriggerKey}
              {...(onMoveTrigger !== undefined ? { onMoveTrigger } : {})}
              {...(onReorderTrigger !== undefined ? { onReorderTrigger } : {})}
              {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
            />
          </TabsContent>

          <TabsContent value="state" className="pt-2.5">
            <StateEditor
              draft={layer}
              hasEffectiveState={effectiveFolded.hasStateTracking}
              effectiveTables={effectiveFolded.tables}
              {...(effectiveFolded.provenance.tables !== undefined
                ? { tableProvenance: effectiveFolded.provenance.tables }
                : {})}
              stateTreeDiff={stateTreeDiff}
              {...(layerTitles !== undefined ? { layerTitles } : {})}
              {...(inheritedFolded.stateContract !== undefined
                ? { inheritedStateContract: inheritedFolded.stateContract }
                : {})}
              onUpsertStateField={onUpsertStateField}
              onRemoveStateFieldKey={onRemoveStateFieldKey}
              onSetInitialStateMerge={onSetInitialStateMerge}
              onUpsertTable={onUpsertTable}
              onMaskTable={onMaskTable}
              onRemoveTableKey={onRemoveTableKey}
              {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
            />
          </TabsContent>

          <TabsContent value="scripts" className="pt-2.5">
            <AdvancedSandboxEditor
              draft={layer}
              effectiveFolded={effectiveFolded}
              {...(projectId !== undefined ? { projectId } : {})}
              {...(sandboxUiSourceLayerId !== undefined ? { sandboxUiSourceLayerId } : {})}
              onUpsertScript={onUpsertScript}
              onMaskScript={onMaskScript}
              onRemoveScriptKey={onRemoveScriptKey}
              onSetSandboxUi={onSetSandboxUi}
              onSetPermissions={onSetPermissions}
              onSetRemoteInput={onSetRemoteInput}
              {...(onOpenFullFrontendPreview !== undefined ? { onOpenFullFrontendPreview } : {})}
              {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
            />
          </TabsContent>

          <TabsContent value="capabilities" className="pt-2.5">
            <CapabilitiesHostEditor
              draft={layer}
              {...(projectId !== undefined ? { projectId } : {})}
              inheritedCapabilities={inheritedFolded.capabilities}
              effectiveFolded={effectiveFolded}
              capabilityDiffs={capabilityDiffs}
              {...(layerTitles !== undefined ? { layerTitles } : {})}
              onMountCapability={onMountCapability}
              onSetCapabilityConfig={onSetCapabilityConfig}
              onMaskCapability={onMaskCapability}
              onRemoveCapabilityKey={onRemoveCapabilityKey}
              {...(onPromoteToRecipe !== undefined ? { onPromoteToRecipe } : {})}
              {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
            />
          </TabsContent>
        </Tabs>
      </section>
    </div>
  );
}
