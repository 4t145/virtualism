import { useLocalization } from '@fluent/react';
import {
  BUILTIN_CAPABILITY_IDS,
  type CapabilityConfigValue,
  type FoldedLayerComposition,
  type JsonObject,
  type LayerId,
  type LayerSectionPatch,
  type LayerTriggerPatch,
  type RemoteLayerInputLock,
  readCastCapability,
  readOpeningsCapability,
  type SandboxMechanicScriptDef,
  type SandboxPermissionsDef,
  type SandboxUiSurfaceDef,
  type StateFieldSchema,
} from '@virtualism/shared';
import { Anchor, Code2, Database, Sparkles, Users } from 'lucide-react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Tabs, TabsContent, TabsList, TabsTrigger } from '../../../shared/ui.ts';
import type { CapabilityTriState } from '../model/capability-editors.ts';
import type { StudioPrimitiveKey } from '../model/geometric-matrix.ts';
import type { ActiveLayerEditorState } from '../model/layer-algebra-store.ts';
import type {
  CapabilityDiffEntry,
  SectionDiffEntry,
  TreeDiffResult,
  TriggerDiffEntry,
} from '../model/tree-diff.ts';
import { AdvancedSandboxEditor } from './editors/advanced-sandbox-editor.tsx';
import { CastOpeningsEditor } from './editors/cast-openings-editor.tsx';
import { SectionsEditor } from './editors/sections-editor.tsx';
import { StateEditor } from './editors/state-editor.tsx';
import { TriggersEditor } from './editors/triggers-editor.tsx';

export interface LayerEditorViewProps {
  readonly editor: ActiveLayerEditorState;
  readonly activeTab: StudioPrimitiveKey;
  readonly inheritedFolded: FoldedLayerComposition;
  readonly effectiveFolded: FoldedLayerComposition;
  readonly stateTreeDiff: TreeDiffResult;
  readonly capabilityDiffs: readonly CapabilityDiffEntry[];
  readonly sectionDiffs: Readonly<Record<string, SectionDiffEntry>>;
  readonly triggerDiffs: Readonly<Record<string, TriggerDiffEntry>>;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly onTabChange: (tab: StudioPrimitiveKey) => void;
  readonly onUpsertSection: (sectionId: string, patch: Readonly<LayerSectionPatch>) => boolean;
  readonly onMaskSection: (sectionId: string) => void;
  readonly onRemoveSectionKey: (sectionId: string) => void;
  readonly onUpsertTrigger: (triggerId: string, patch: Readonly<LayerTriggerPatch>) => void;
  readonly onMaskTrigger: (triggerId: string) => void;
  readonly onRemoveTriggerKey: (triggerId: string) => void;
  readonly onUpsertStateField: (fieldKey: string, schema: StateFieldSchema | null) => void;
  readonly onRemoveStateFieldKey: (fieldKey: string) => void;
  readonly onSetInitialStateMerge: (initialStateMerge: JsonObject | undefined) => void;
  readonly onSetCapabilityMode: (capId: string, mode: CapabilityTriState) => void;
  readonly onSetCapabilityConfig: (capId: string, value: CapabilityConfigValue | null) => void;
  readonly onPromoteToRecipe: () => void;
  readonly onUpsertScript: (scriptId: string, script: Readonly<SandboxMechanicScriptDef>) => void;
  readonly onMaskScript: (scriptId: string) => void;
  readonly onRemoveScriptKey: (scriptId: string) => void;
  readonly onUpsertTable: (tableKey: string, data: JsonObject) => void;
  readonly onMaskTable: (tableKey: string) => void;
  readonly onRemoveTableKey: (tableKey: string) => void;
  readonly onSetSandboxUi: (surface: SandboxUiSurfaceDef | null | undefined) => void;
  readonly onSetPermissions: (permissions: SandboxPermissionsDef | null | undefined) => void;
  readonly onSetRemoteInput: (layerId: LayerId, lock: RemoteLayerInputLock | undefined) => void;
}

function isStudioPrimitiveKey(value: string): value is StudioPrimitiveKey {
  return (
    value === 'sections' ||
    value === 'triggers' ||
    value === 'state' ||
    value === 'cast' ||
    value === 'advanced'
  );
}

/**
 * Self Layer authoring surface (`focus.kind === 'self'`).
 * Opens directly onto the 5 clean progressive-disclosure tabs (`提示词 | 触发词 | 状态与数据 | 角色与开场 | 脚本与高级`)
 * while document metadata stays tucked inside the collapsible `DocPropertiesDrawer`.
 */
export function LayerEditorView({
  editor,
  activeTab,
  inheritedFolded,
  effectiveFolded,
  stateTreeDiff,
  capabilityDiffs,
  sectionDiffs,
  triggerDiffs,
  layerTitles,
  onTabChange,
  onUpsertSection,
  onMaskSection,
  onRemoveSectionKey,
  onUpsertTrigger,
  onMaskTrigger,
  onRemoveTriggerKey,
  onUpsertStateField,
  onRemoveStateFieldKey,
  onSetInitialStateMerge,
  onSetCapabilityMode,
  onSetCapabilityConfig,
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
}: LayerEditorViewProps) {
  const { l10n } = useLocalization();
  const { draft } = editor;

  const sectionCount = Object.keys(draft.sections ?? {}).length;
  const triggerCount = Object.keys(draft.triggers ?? {}).length;
  const stateCount =
    Object.keys(draft.state?.fieldsPatch ?? {}).length +
    Object.keys(draft.state?.initialStateMerge ?? {}).length +
    Object.keys(draft.tables ?? {}).length;

  const castData = readCastCapability(draft.capabilities);
  const openingsList = readOpeningsCapability(draft.capabilities);
  const castTabCount =
    Object.keys(castData.actors).length +
    openingsList.length +
    (castData.playerPersona !== undefined ? 1 : 0);

  const nonCastCapCount = Object.keys(draft.capabilities ?? {}).filter(
    (id) => id !== BUILTIN_CAPABILITY_IDS.cast && id !== BUILTIN_CAPABILITY_IDS.openings,
  ).length;
  const advancedTabCount =
    Object.keys(draft.scripts ?? {}).length +
    (draft.sandboxUi !== undefined && draft.sandboxUi !== null ? 1 : 0) +
    nonCastCapCount;

  return (
    <section
      data-single-layer-editor={draft.id}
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
        <TabsList className="w-full justify-start overflow-x-auto">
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
          <TabsTrigger value="cast" data-primitive-tab="cast">
            <Users className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-prim-tab-cast')}</span>
            {castTabCount > 0 && (
              <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                {castTabCount}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="advanced" data-primitive-tab="advanced">
            <Code2 className="h-3.5 w-3.5 text-fg-secondary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-prim-tab-advanced')}</span>
            {advancedTabCount > 0 && (
              <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                {advancedTabCount}
              </Badge>
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="sections" className="pt-2.5">
          <SectionsEditor
            draft={draft}
            inheritedSections={inheritedFolded.sections}
            sectionDiffs={sectionDiffs}
            {...(layerTitles !== undefined ? { layerTitles } : {})}
            onUpsertSection={onUpsertSection}
            onMaskSection={onMaskSection}
            onRemoveSectionKey={onRemoveSectionKey}
          />
        </TabsContent>

        <TabsContent value="triggers" className="pt-2.5">
          <TriggersEditor
            draft={draft}
            inheritedTriggers={inheritedFolded.triggers}
            triggerDiffs={triggerDiffs}
            {...(layerTitles !== undefined ? { layerTitles } : {})}
            onUpsertTrigger={onUpsertTrigger}
            onMaskTrigger={onMaskTrigger}
            onRemoveTriggerKey={onRemoveTriggerKey}
          />
        </TabsContent>

        <TabsContent value="state" className="pt-2.5">
          <StateEditor
            draft={draft}
            hasEffectiveState={effectiveFolded.hasStateTracking}
            effectiveTables={effectiveFolded.tables}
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
          />
        </TabsContent>

        <TabsContent value="cast" className="pt-2.5">
          <CastOpeningsEditor
            draft={draft}
            inheritedCapabilities={inheritedFolded.capabilities}
            capabilityDiffs={capabilityDiffs}
            {...(layerTitles !== undefined ? { layerTitles } : {})}
            onSetCapabilityMode={onSetCapabilityMode}
            onSetCapabilityConfig={onSetCapabilityConfig}
            onPromoteToRecipe={onPromoteToRecipe}
          />
        </TabsContent>

        <TabsContent value="advanced" className="pt-2.5">
          <AdvancedSandboxEditor
            draft={draft}
            inheritedCapabilities={inheritedFolded.capabilities}
            effectiveFolded={effectiveFolded}
            capabilityDiffs={capabilityDiffs}
            onSetCapabilityMode={onSetCapabilityMode}
            onSetCapabilityConfig={onSetCapabilityConfig}
            onUpsertScript={onUpsertScript}
            onMaskScript={onMaskScript}
            onRemoveScriptKey={onRemoveScriptKey}
            onSetSandboxUi={onSetSandboxUi}
            onSetPermissions={onSetPermissions}
            onSetRemoteInput={onSetRemoteInput}
          />
        </TabsContent>
      </Tabs>
    </section>
  );
}
