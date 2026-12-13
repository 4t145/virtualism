import { useLocalization } from '@fluent/react';
import {
  type CapabilityConfigValue,
  DEFAULT_LAYER_SECTION_SLOT,
  type FoldedLayerComposition,
  formatScriptMention,
  formatTableMention,
  formatUiMention,
  type LayerId,
  type LayerProvenanceEntry,
  type LayerSectionPatch,
  type LayerTriggerPatch,
  type PromptLayerDef,
  type ResolvedLayerSection,
  type ResolvedLayerTrigger,
  type SandboxUiSurfaceDef,
} from '@virtualism/shared';
import {
  Anchor,
  Code2,
  Database,
  Info,
  LayoutPanelTop,
  Pin,
  Plus,
  Puzzle,
  RotateCcw,
  Sparkles,
  Table2,
  Wrench,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  CollapsiblePanel,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TavernJsonTree,
  useTavernStudioState,
} from '../../../shared/ui.ts';
import type { StudioPrimitiveKey } from '../model/geometric-matrix.ts';
import {
  type CapabilityDiffEntry,
  resolveLayerDisplayTitle,
  type SectionDiffEntry,
  type TreeDiffResult,
  type TriggerDiffEntry,
} from '../model/tree-diff.ts';
import { AiReferenceButton } from './ai-reference-button.tsx';
import { CapabilitiesHostEditor } from './editors/capabilities-host-editor.tsx';
import {
  type SectionAnchorOption,
  SectionEditDialog,
  type SectionEditInitialValue,
} from './editors/section-edit-dialog.tsx';
import { TriggerEditDialog, type TriggerEditInitialValue } from './editors/trigger-edit-dialog.tsx';
import { SandboxPreviewWorkbench } from './sandbox-preview-workbench.tsx';
import { SectionCard } from './section-card.tsx';
import { StateTreeDiffExplorer } from './state-tree-diff-explorer.tsx';
import { DeletedDiffCard } from './text-diff-block.tsx';
import { TriggerCard } from './trigger-card.tsx';

export interface FoldedPrimitivesViewProps {
  readonly activeTab: StudioPrimitiveKey;
  readonly onTabChange: (tab: StudioPrimitiveKey) => void;
  readonly projectId?: LayerId;
  readonly folded: FoldedLayerComposition;
  readonly inheritedFolded: FoldedLayerComposition;
  readonly selfDraft: PromptLayerDef;
  readonly removedSections: readonly LayerProvenanceEntry[];
  readonly removedTriggers: readonly LayerProvenanceEntry[];
  readonly stateTreeDiff: TreeDiffResult;
  readonly capabilityDiffs: readonly CapabilityDiffEntry[];
  readonly sectionDiffs: Readonly<Record<string, SectionDiffEntry>>;
  readonly triggerDiffs: Readonly<Record<string, TriggerDiffEntry>>;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly onUpsertSectionPatch: (sectionId: string, patch: Readonly<LayerSectionPatch>) => boolean;
  readonly onSuppressSection: (sectionId: string) => void;
  readonly onRestoreSection: (sectionId: string) => void;
  readonly onMoveMergedSection?: (sectionId: string, direction: 'up' | 'down') => void;
  readonly onReorderMergedSection?: (sourceId: string, targetIndex: number) => void;
  readonly onResetSectionOrder?: () => void;
  readonly onUpsertTriggerPatch: (triggerId: string, patch: Readonly<LayerTriggerPatch>) => void;
  readonly onSuppressTrigger: (triggerId: string) => void;
  readonly onRestoreTrigger: (triggerId: string) => void;
  readonly onMountCapability: (capId: string, initialValue: CapabilityConfigValue) => void;
  readonly onSetCapabilityConfig: (capId: string, value: CapabilityConfigValue) => void;
  readonly onMaskCapability: (capId: string) => void;
  readonly onRemoveCapabilityKey: (capId: string) => void;
  readonly onPromoteToRecipe?: () => void;
  readonly onOpenFullFrontendPreview?: (surface: SandboxUiSurfaceDef) => void;
  readonly onJumpToEditSandboxUi?: () => void;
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
 * Merged Overview (`focus.kind === 'merged'`): displays the folded final result across the
 * entire project stack across the 5 universal tabs (`提示词 | 触发词 | 状态与数据 | 脚本与界面 | 扩展能力`),
 * writing edits directly through to the Project entry root layer.
 */
export function FoldedPrimitivesView({
  activeTab,
  onTabChange,
  projectId,
  folded,
  inheritedFolded,
  selfDraft,
  removedSections,
  removedTriggers,
  stateTreeDiff,
  capabilityDiffs,
  sectionDiffs,
  triggerDiffs,
  layerTitles,
  onUpsertSectionPatch,
  onSuppressSection,
  onRestoreSection,
  onMoveMergedSection,
  onReorderMergedSection,
  onResetSectionOrder,
  onUpsertTriggerPatch,
  onSuppressTrigger,
  onRestoreTrigger,
  onMountCapability,
  onSetCapabilityConfig,
  onMaskCapability,
  onRemoveCapabilityKey,
  onPromoteToRecipe,
  onOpenFullFrontendPreview,
  onJumpToEditSandboxUi,
  sandboxUiSourceLayerId,
  onReferenceInAiChat,
}: FoldedPrimitivesViewProps) {
  const { l10n } = useLocalization();
  const { service: studioService } = useTavernStudioState();
  const [sectionDialogInitial, setSectionDialogInitial] = useState<SectionEditInitialValue | null>(
    null,
  );
  const [triggerDialogInitial, setTriggerDialogInitial] = useState<TriggerEditInitialValue | null>(
    null,
  );

  const allowActorScoping = studioService.hasActorScopingEnabled(folded.capabilities);

  const inheritedSectionsById = useMemo(() => {
    const map = new Map<string, ResolvedLayerSection>();
    for (const sec of inheritedFolded.sections) {
      map.set(sec.id, sec);
    }
    return map;
  }, [inheritedFolded.sections]);
  const inheritedTriggerIds = useMemo(
    () => new Set(inheritedFolded.triggers.map((t) => t.id)),
    [inheritedFolded.triggers],
  );
  const availableSections = useMemo<readonly SectionAnchorOption[]>(
    () =>
      folded.sections.map((sec) => ({
        id: sec.id,
        ...(sec.title !== undefined ? { title: sec.title } : {}),
      })),
    [folded.sections],
  );
  const foldedSectionIds = useMemo(() => folded.sections.map((sec) => sec.id), [folded.sections]);
  const isCustomSectionOrderPinned =
    folded.sectionOrder !== undefined ||
    (Array.isArray(selfDraft.sectionOrder) && selfDraft.sectionOrder.length > 0);

  const openNewSectionDialog = (): void => {
    setSectionDialogInitial({
      id: '',
      isNew: true,
      title: '',
      slot: DEFAULT_LAYER_SECTION_SLOT,
      before: [],
      after: [],
      mode: 'replace',
      actor: '',
      content: '',
    });
  };

  const openEditSectionDialog = (section: ResolvedLayerSection): void => {
    const existingSelfPatch = selfDraft.sections?.[section.id];
    const inherited = inheritedSectionsById.get(section.id);
    const diff = sectionDiffs[section.id];
    const prov = folded.provenance.sections[section.id];
    const hasSelfPatch = existingSelfPatch !== undefined && existingSelfPatch !== null;
    const baseContent = hasSelfPatch
      ? (diff?.previous?.content ?? section.content)
      : section.content;
    const baseLabel =
      hasSelfPatch && diff?.previousLayerId !== undefined
        ? resolveLayerDisplayTitle(diff.previousLayerId, layerTitles, diff.previousLayerTitle)
        : prov !== undefined
          ? resolveLayerDisplayTitle(prov.winningLayerId, layerTitles)
          : undefined;

    setSectionDialogInitial({
      id: section.id,
      isNew: false,
      title: (hasSelfPatch ? existingSelfPatch.title : undefined) ?? section.title ?? '',
      slot: section.slot,
      before: [...(section.before ?? [])],
      after: [...(section.after ?? [])],
      inheritedHasBefore: (inherited?.before?.length ?? 0) > 0,
      inheritedHasAfter: (inherited?.after?.length ?? 0) > 0,
      mode: (hasSelfPatch ? existingSelfPatch.mode : undefined) ?? 'replace',
      actor: section.actor ?? '',
      content: hasSelfPatch ? existingSelfPatch.content : section.content,
      baseContent,
      ...(baseLabel !== undefined ? { baseLabel } : {}),
    });
  };

  const openNewTriggerDialog = (): void => {
    setTriggerDialogInitial({
      id: '',
      isNew: true,
      channel: 'lore',
      anchors: '',
      guard: '',
      cue: '',
      stickyTurns: '',
      cooldownTurns: '',
      actor: '',
      content: '',
    });
  };

  const openEditTriggerDialog = (trigger: ResolvedLayerTrigger): void => {
    const existingSelfPatch = selfDraft.triggers?.[trigger.id];
    const diff = triggerDiffs[trigger.id];
    const prov = folded.provenance.triggers[trigger.id];
    const hasSelfPatch = existingSelfPatch !== undefined && existingSelfPatch !== null;
    const baseContent = hasSelfPatch
      ? (diff?.previous?.content ?? trigger.content)
      : trigger.content;
    const baseLabel =
      hasSelfPatch && diff?.previousLayerId !== undefined
        ? resolveLayerDisplayTitle(diff.previousLayerId, layerTitles, diff.previousLayerTitle)
        : prov !== undefined
          ? resolveLayerDisplayTitle(prov.winningLayerId, layerTitles)
          : undefined;

    setTriggerDialogInitial({
      id: trigger.id,
      isNew: false,
      channel: trigger.channel,
      anchors: trigger.anchors.join(', '),
      guard: trigger.guard ?? '',
      cue: trigger.cue ?? '',
      stickyTurns:
        trigger.lifecycle?.stickyTurns !== undefined ? String(trigger.lifecycle.stickyTurns) : '',
      cooldownTurns:
        trigger.lifecycle?.cooldownTurns !== undefined
          ? String(trigger.lifecycle.cooldownTurns)
          : '',
      actor: trigger.actor ?? '',
      content: trigger.content,
      baseContent,
      ...(baseLabel !== undefined ? { baseLabel } : {}),
    });
  };

  const foldedScripts = Object.values(folded.scripts);
  const foldedTables = Object.entries(folded.tables);
  const stateTabCount = stateTreeDiff.roots.length + foldedTables.length;
  const scriptsTabCount = foldedScripts.length + (folded.sandboxUi !== undefined ? 1 : 0);
  const capabilitiesTabCount = new Set<string>([
    ...Object.keys(folded.capabilities),
    ...Object.keys(selfDraft.capabilities ?? {}),
  ]).size;

  const removedCapDiffs = useMemo(
    () =>
      capabilityDiffs.filter(
        (item) =>
          !item.active &&
          !(
            selfDraft.capabilities !== undefined &&
            Object.hasOwn(selfDraft.capabilities, item.capabilityId)
          ),
      ),
    [capabilityDiffs, selfDraft.capabilities],
  );

  return (
    <section
      data-folded-primitives-view="true"
      className="space-y-3 rounded-xl border border-border-subtle bg-surface-panel p-3.5"
    >
      {/* Compact Context Banner: Direct Write-Through into Project Root */}
      <div
        data-merged-context-banner="true"
        className="flex items-start gap-2 rounded-lg border border-accent-primary/30 bg-accent-primary/10 px-3 py-2 text-[11px] leading-relaxed text-fg-secondary"
      >
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
        <span>{formatFluentMessage(l10n, 'lanes-merged-context-banner')}</span>
      </div>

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
            {folded.sections.length > 0 && (
              <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                {folded.sections.length}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="triggers" data-primitive-tab="triggers">
            <Sparkles className="h-3.5 w-3.5 text-lane-ephemeral" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-prim-tab-triggers')}</span>
            {folded.triggers.length > 0 && (
              <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                {folded.triggers.length}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="state" data-primitive-tab="state">
            <Database className="h-3.5 w-3.5 text-lane-ledger" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-prim-tab-state')}</span>
            {stateTabCount > 0 && (
              <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                {stateTabCount}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="scripts" data-primitive-tab="scripts">
            <Code2 className="h-3.5 w-3.5 text-fg-secondary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-prim-tab-scripts')}</span>
            {scriptsTabCount > 0 && (
              <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                {scriptsTabCount}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="capabilities" data-primitive-tab="capabilities">
            <Puzzle className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-prim-tab-capabilities')}</span>
            {capabilitiesTabCount > 0 && (
              <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                {capabilitiesTabCount}
              </Badge>
            )}
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Folded Sections */}
        <TabsContent value="sections" className="space-y-3 pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-tier0-hint')}
            </span>
            <Button variant="secondary" size="sm" onClick={openNewSectionDialog}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-tier0-add-block')}</span>
            </Button>
          </div>

          {isCustomSectionOrderPinned && (
            <div
              data-pinned-section-order-bar="true"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent-primary/35 bg-accent-primary/10 px-3 py-2 text-[11px] text-fg-secondary"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <Pin className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-section-order-pinned-notice')}</span>
              </div>
              {onResetSectionOrder !== undefined && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-6 shrink-0 px-2 text-[11px]"
                  data-reset-section-order="true"
                  onClick={onResetSectionOrder}
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'lanes-section-order-reset-btn')}</span>
                </Button>
              )}
            </div>
          )}

          {folded.sections.length === 0 && removedSections.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border-strong bg-surface-canvas/60 p-4 text-center text-xs text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-tier0-empty')}
            </p>
          ) : (
            <div className="space-y-2">
              {folded.sections.map((section, index) => {
                const prov = folded.provenance.sections[section.id];
                const diff = sectionDiffs[section.id];
                const canRevertSelf =
                  selfDraft.sections !== undefined &&
                  Object.hasOwn(selfDraft.sections, section.id) &&
                  inheritedSectionsById.has(section.id);
                const reorderConfig =
                  foldedSectionIds.length > 1 &&
                  onMoveMergedSection !== undefined &&
                  onReorderMergedSection !== undefined
                    ? {
                        allIds: foldedSectionIds,
                        index,
                        onMove: onMoveMergedSection,
                        onReorder: onReorderMergedSection,
                      }
                    : undefined;
                return (
                  <SectionCard
                    key={section.id}
                    section={section}
                    layerId={selfDraft.id}
                    {...(prov !== undefined ? { provenance: prov } : {})}
                    {...(diff !== undefined ? { sectionDiff: diff } : {})}
                    {...(layerTitles !== undefined ? { layerTitles } : {})}
                    {...(reorderConfig !== undefined ? { reorder: reorderConfig } : {})}
                    canRevertSelf={canRevertSelf}
                    onEdit={openEditSectionDialog}
                    onSuppress={onSuppressSection}
                    onRevertSelf={onRestoreSection}
                    {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
                  />
                );
              })}

              {removedSections.map((entry) => {
                const diff = sectionDiffs[entry.key];
                const canRestore =
                  selfDraft.sections !== undefined && Object.hasOwn(selfDraft.sections, entry.key);
                return (
                  <DeletedDiffCard
                    key={entry.key}
                    kind="section"
                    itemId={entry.key}
                    {...(diff?.previous?.title !== undefined
                      ? { itemTitle: diff.previous.title }
                      : {})}
                    {...(diff?.previous?.content !== undefined
                      ? { deletedContent: diff.previous.content }
                      : {})}
                    removedByLayerId={diff?.removedByLayerId ?? entry.winningLayerId}
                    removedByLayerTitle={diff?.removedByLayerTitle ?? entry.winningLayerId}
                    {...(diff?.previousLayerId !== undefined
                      ? { previousLayerId: diff.previousLayerId }
                      : entry.originLayerId !== entry.winningLayerId
                        ? { previousLayerId: entry.originLayerId }
                        : {})}
                    {...(diff?.previousLayerTitle !== undefined
                      ? { previousLayerTitle: diff.previousLayerTitle }
                      : {})}
                    {...(layerTitles !== undefined ? { layerTitles } : {})}
                    canRestore={canRestore}
                    onRestore={() => onRestoreSection(entry.key)}
                  />
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* Tab 2: Folded Triggers */}
        <TabsContent value="triggers" className="space-y-3 pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-tier2-hint')}
            </span>
            <Button variant="secondary" size="sm" onClick={openNewTriggerDialog}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-triggers-add')}</span>
            </Button>
          </div>

          {folded.triggers.length === 0 && removedTriggers.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border-strong bg-surface-canvas/60 p-4 text-center text-xs text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-triggers-empty')}
            </p>
          ) : (
            <div className="space-y-2">
              {folded.triggers.map((trigger) => {
                const prov = folded.provenance.triggers[trigger.id];
                const diff = triggerDiffs[trigger.id];
                const canRevertSelf =
                  selfDraft.triggers !== undefined &&
                  Object.hasOwn(selfDraft.triggers, trigger.id) &&
                  inheritedTriggerIds.has(trigger.id);
                return (
                  <TriggerCard
                    key={trigger.id}
                    trigger={trigger}
                    layerId={selfDraft.id}
                    {...(prov !== undefined ? { provenance: prov } : {})}
                    {...(diff !== undefined ? { triggerDiff: diff } : {})}
                    {...(layerTitles !== undefined ? { layerTitles } : {})}
                    canRevertSelf={canRevertSelf}
                    onEdit={openEditTriggerDialog}
                    onSuppress={onSuppressTrigger}
                    onRevertSelf={onRestoreTrigger}
                    {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
                  />
                );
              })}

              {removedTriggers.map((entry) => {
                const diff = triggerDiffs[entry.key];
                const canRestore =
                  selfDraft.triggers !== undefined && Object.hasOwn(selfDraft.triggers, entry.key);
                const metaParts: string[] = [];
                if (diff?.previous?.guard !== undefined) {
                  metaParts.push(
                    formatFluentMessage(l10n, 'lanes-tier2-when-badge', {
                      when: diff.previous.guard,
                    }),
                  );
                }
                if (diff?.previous !== undefined && diff.previous.anchors.length > 0) {
                  metaParts.push(
                    formatFluentMessage(l10n, 'lanes-tier2-keywords-badge', {
                      keywords: diff.previous.anchors.join(', '),
                    }),
                  );
                }
                return (
                  <DeletedDiffCard
                    key={entry.key}
                    kind="trigger"
                    itemId={entry.key}
                    {...(metaParts.length > 0 ? { deletedMetaSummary: metaParts.join(' · ') } : {})}
                    {...(diff?.previous?.content !== undefined
                      ? { deletedContent: diff.previous.content }
                      : {})}
                    removedByLayerId={diff?.removedByLayerId ?? entry.winningLayerId}
                    removedByLayerTitle={diff?.removedByLayerTitle ?? entry.winningLayerId}
                    {...(diff?.previousLayerId !== undefined
                      ? { previousLayerId: diff.previousLayerId }
                      : entry.originLayerId !== entry.winningLayerId
                        ? { previousLayerId: entry.originLayerId }
                        : {})}
                    {...(diff?.previousLayerTitle !== undefined
                      ? { previousLayerTitle: diff.previousLayerTitle }
                      : {})}
                    {...(layerTitles !== undefined ? { layerTitles } : {})}
                    canRestore={canRestore}
                    onRestore={() => onRestoreTrigger(entry.key)}
                  />
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* Tab 3: State & Static Lookup Tables */}
        <TabsContent value="state" className="space-y-3 pt-2.5 text-xs">
          <div
            className={
              folded.hasStateTracking
                ? 'flex items-start gap-2.5 rounded-lg border border-accent-primary/40 bg-accent-primary/10 p-3'
                : 'flex items-start gap-2.5 rounded-lg border border-status-success/40 bg-status-success/10 p-3'
            }
          >
            <Database
              className={
                folded.hasStateTracking
                  ? 'mt-0.5 h-4 w-4 shrink-0 text-accent-primary'
                  : 'mt-0.5 h-4 w-4 shrink-0 text-status-success'
              }
              aria-hidden="true"
            />
            <div className="space-y-1">
              <Badge variant={folded.hasStateTracking ? 'accent' : 'success'}>
                {formatFluentMessage(
                  l10n,
                  folded.hasStateTracking
                    ? 'lanes-state-emergent-active-badge'
                    : 'lanes-state-zero-badge',
                )}
              </Badge>
              <p className="text-[11px] text-fg-secondary">
                {formatFluentMessage(
                  l10n,
                  folded.hasStateTracking
                    ? 'lanes-state-emergent-active-desc'
                    : 'lanes-state-zero-desc',
                )}
              </p>
            </div>
          </div>

          {stateTreeDiff.roots.length > 0 && (
            <StateTreeDiffExplorer
              diff={stateTreeDiff}
              {...(layerTitles !== undefined ? { layerTitles } : {})}
              scope="folded-state"
              {...(onReferenceInAiChat !== undefined
                ? { onReferenceStateField: onReferenceInAiChat }
                : {})}
            />
          )}

          {Object.keys(folded.initialWorldState).length > 0 && (
            <CollapsiblePanel
              title={formatFluentMessage(l10n, 'lanes-folded-initial-state-toggle')}
              defaultOpen={false}
            >
              <div data-folded-initial-state-json="true" className="max-h-64 overflow-auto">
                <TavernJsonTree
                  data={folded.initialWorldState}
                  label={formatFluentMessage(l10n, 'lanes-folded-initial-state-toggle')}
                  copyable={true}
                  expandTopLevel={true}
                />
              </div>
            </CollapsiblePanel>
          )}

          {foldedTables.length > 0 && (
            <div className="space-y-2 border-t border-border-subtle pt-3">
              <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
                <Table2 className="h-3.5 w-3.5 text-lane-ledger" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-sandbox-tables-heading')}</span>
                <Badge variant="muted" className="font-mono text-[10px]">
                  {foldedTables.length}
                </Badge>
              </div>
              <div className="space-y-2">
                {foldedTables.map(([tableKey, tableData]) => {
                  const tableSourceLayerId =
                    folded.provenance.tables?.[tableKey]?.winningLayerId ?? selfDraft.id;
                  return (
                    <CollapsiblePanel
                      key={tableKey}
                      title={tableKey}
                      defaultOpen={false}
                      {...(onReferenceInAiChat !== undefined
                        ? {
                            headerActions: (
                              <AiReferenceButton
                                mention={formatTableMention(tableKey, tableSourceLayerId)}
                                onReference={onReferenceInAiChat}
                              />
                            ),
                          }
                        : {})}
                    >
                      <div className="max-h-48 overflow-auto">
                        <TavernJsonTree
                          data={tableData}
                          label={tableKey}
                          copyable={true}
                          expandTopLevel={true}
                        />
                      </div>
                    </CollapsiblePanel>
                  );
                })}
              </div>
            </div>
          )}
        </TabsContent>

        {/* Tab 4: Folded Sandbox Scripts, HUD & Emergent Tools */}
        <TabsContent value="scripts" className="space-y-3 pt-2.5 text-xs">
          {foldedScripts.length > 0 && (
            <div className="space-y-1.5 rounded-lg border border-border-subtle bg-surface-canvas p-3">
              <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
                <Code2 className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-sandbox-scripts-heading')}</span>
                <Badge variant="muted" className="font-mono text-[10px]">
                  {foldedScripts.length}
                </Badge>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {foldedScripts.map((script) => (
                  <span key={script.id} className="inline-flex items-center gap-0.5">
                    <Badge variant="accent" className="font-mono text-[11px]">
                      {script.id}
                    </Badge>
                    {onReferenceInAiChat !== undefined && (
                      <AiReferenceButton
                        mention={formatScriptMention(
                          script.id,
                          folded.provenance.scripts?.[script.id]?.winningLayerId ?? selfDraft.id,
                        )}
                        onReference={onReferenceInAiChat}
                        className="h-5 w-5"
                      />
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}

          {folded.sandboxUi !== undefined ? (
            <div className="space-y-2">
              {onReferenceInAiChat !== undefined && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-canvas px-3 py-2">
                  <div className="flex min-w-0 items-center gap-1.5 font-medium text-fg-primary">
                    <LayoutPanelTop
                      className="h-3.5 w-3.5 shrink-0 text-accent-primary"
                      aria-hidden="true"
                    />
                    <span className="truncate">
                      {formatFluentMessage(l10n, 'lanes-sandbox-ui-heading')}
                    </span>
                  </div>
                  <AiReferenceButton
                    variant="labeled"
                    mention={formatUiMention(sandboxUiSourceLayerId ?? selfDraft.id)}
                    onReference={onReferenceInAiChat}
                  />
                </div>
              )}
              <SandboxPreviewWorkbench
                surface={folded.sandboxUi}
                folded={folded}
                {...(projectId !== undefined ? { projectId } : { projectId: selfDraft.id })}
                worldTitle={selfDraft.title}
                {...(onOpenFullFrontendPreview !== undefined
                  ? { onExpandFullPreview: onOpenFullFrontendPreview }
                  : {})}
                {...(onJumpToEditSandboxUi !== undefined
                  ? { onEditHtml: onJumpToEditSandboxUi }
                  : {})}
              />
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-dashed border-border-subtle bg-surface-canvas/50 p-3.5">
              <div className="flex min-w-0 items-start gap-2">
                <LayoutPanelTop
                  className="mt-0.5 h-4 w-4 shrink-0 text-fg-muted"
                  aria-hidden="true"
                />
                <div className="space-y-0.5">
                  <div className="font-medium text-fg-primary">
                    {formatFluentMessage(l10n, 'lanes-sandbox-ui-heading')}
                  </div>
                  <p className="text-[11px] text-fg-muted">
                    {formatFluentMessage(
                      l10n,
                      foldedScripts.length === 0
                        ? 'lanes-folded-scripts-empty'
                        : 'lanes-merged-sandbox-ui-empty-desc',
                    )}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {onJumpToEditSandboxUi !== undefined && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="h-7 shrink-0 px-2.5 text-xs"
                    data-merged-configure-sandbox-ui="true"
                    onClick={onJumpToEditSandboxUi}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {formatFluentMessage(l10n, 'lanes-merged-configure-sandbox-ui-btn')}
                    </span>
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Emergent Tools Summary */}
          <div className="space-y-1.5 rounded-lg border border-border-subtle bg-surface-canvas p-3">
            <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
              <Wrench className="h-3.5 w-3.5 text-lane-ledger" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-tools-heading')}</span>
            </div>
            {folded.activeToolNames.length === 0 ? (
              <Badge variant="success">{formatFluentMessage(l10n, 'lanes-tools-zero-badge')}</Badge>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {folded.activeToolNames.map((toolName) => (
                  <Badge key={toolName} variant="accent" className="font-mono">
                    {toolName}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </TabsContent>

        {/* Tab 5: Plug-in Secondary Capabilities Host (write-through into Project Entry Root) */}
        <TabsContent value="capabilities" className="space-y-3 pt-2.5 text-xs">
          <CapabilitiesHostEditor
            draft={selfDraft}
            {...(projectId !== undefined ? { projectId } : {})}
            inheritedCapabilities={inheritedFolded.capabilities}
            effectiveFolded={folded}
            capabilityDiffs={capabilityDiffs}
            {...(layerTitles !== undefined ? { layerTitles } : {})}
            onMountCapability={onMountCapability}
            onSetCapabilityConfig={onSetCapabilityConfig}
            onMaskCapability={onMaskCapability}
            onRemoveCapabilityKey={onRemoveCapabilityKey}
            {...(onPromoteToRecipe !== undefined ? { onPromoteToRecipe } : {})}
            {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
          />

          {removedCapDiffs.length > 0 && (
            <div className="space-y-2 border-t border-border-subtle pt-3">
              <div className="font-semibold text-status-danger">
                {formatFluentMessage(l10n, 'lanes-diff-cap-removed-heading', {
                  count: removedCapDiffs.length,
                })}
              </div>
              {removedCapDiffs.map((capDiff) => {
                const removerTitle = resolveLayerDisplayTitle(
                  capDiff.removedByLayerId ?? capDiff.winningLayerId,
                  layerTitles,
                  capDiff.removedByLayerTitle ?? capDiff.winningLayerTitle,
                );
                const prevTitle = resolveLayerDisplayTitle(
                  capDiff.previousLayerId ?? capDiff.originLayerId,
                  layerTitles,
                  capDiff.previousLayerTitle ?? capDiff.originLayerTitle,
                );
                const reg = studioService.getCapability(capDiff.capabilityId);
                return (
                  <div
                    key={capDiff.capabilityId}
                    data-capability-disabled-diff={capDiff.capabilityId}
                    className="space-y-1.5 rounded-lg border border-status-danger/45 bg-status-danger/10 p-2.5"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="danger" className="font-mono">
                        ✕
                      </Badge>
                      <span className="font-semibold text-fg-primary line-through">
                        {reg !== undefined ? reg.label() : capDiff.capabilityId}
                      </span>
                      <span className="text-[11px] text-status-danger">
                        {formatFluentMessage(l10n, 'lanes-diff-cap-disabled-notice', {
                          remover: removerTitle,
                          origin: prevTitle,
                        })}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Dedicated Modal Dialogs for Merged Overview Write-Through */}
      <SectionEditDialog
        open={sectionDialogInitial !== null}
        scope="stack-override"
        initial={sectionDialogInitial}
        availableSections={availableSections}
        allowActorScoping={allowActorScoping}
        onOpenChange={(open) => {
          if (!open) {
            setSectionDialogInitial(null);
          }
        }}
        onSubmit={onUpsertSectionPatch}
      />

      <TriggerEditDialog
        open={triggerDialogInitial !== null}
        scope="stack-override"
        initial={triggerDialogInitial}
        allowActorScoping={allowActorScoping}
        onOpenChange={(open) => {
          if (!open) {
            setTriggerDialogInitial(null);
          }
        }}
        onSubmit={onUpsertTriggerPatch}
      />
    </section>
  );
}
