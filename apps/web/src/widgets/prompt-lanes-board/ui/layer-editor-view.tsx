import { useLocalization } from '@fluent/react';
import {
  type CapabilityConfigValue,
  type FoldedLayerComposition,
  type JsonObject,
  type LayerArchetype,
  type LayerId,
  type LayerSectionPatch,
  type LayerTriggerPatch,
  type PromptLayerDef,
  parseLayerId,
  type StateFieldSchema,
} from '@virtualism/shared';
import { Anchor, Cpu, Database, RotateCcw, Save, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '../../../shared/ui.ts';
import { ALL_LAYER_ARCHETYPES, archetypeLabelId } from '../model/archetypes.ts';
import type { CapabilityTriState } from '../model/capability-editors.ts';
import type { StudioPrimitiveKey } from '../model/geometric-matrix.ts';
import type { ActiveLayerEditorState, DraftLayerMetaPatch } from '../model/layer-algebra-store.ts';
import type {
  CapabilityDiffEntry,
  SectionDiffEntry,
  TreeDiffResult,
  TriggerDiffEntry,
} from '../model/tree-diff.ts';
import { CapabilitiesEditor } from './editors/capabilities-editor.tsx';
import { SectionsEditor } from './editors/sections-editor.tsx';
import { StateEditor } from './editors/state-editor.tsx';
import { TriggersEditor } from './editors/triggers-editor.tsx';

export interface LayerEditorViewProps {
  readonly editor: ActiveLayerEditorState;
  readonly catalog: readonly PromptLayerDef[];
  readonly activeTab: StudioPrimitiveKey;
  readonly inheritedFolded: FoldedLayerComposition;
  readonly effectiveFolded: FoldedLayerComposition;
  readonly stateTreeDiff: TreeDiffResult;
  readonly capabilityDiffs: readonly CapabilityDiffEntry[];
  readonly sectionDiffs: Readonly<Record<string, SectionDiffEntry>>;
  readonly triggerDiffs: Readonly<Record<string, TriggerDiffEntry>>;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly saving: boolean;
  readonly onTabChange: (tab: StudioPrimitiveKey) => void;
  readonly onUpdateMeta: (patch: Readonly<DraftLayerMetaPatch>) => void;
  readonly onUpsertSection: (sectionId: string, patch: Readonly<LayerSectionPatch>) => boolean;
  readonly onMaskSection: (sectionId: string) => void;
  readonly onRemoveSectionKey: (sectionId: string) => void;
  readonly onUpsertTrigger: (triggerId: string, patch: Readonly<LayerTriggerPatch>) => void;
  readonly onMaskTrigger: (triggerId: string) => void;
  readonly onRemoveTriggerKey: (triggerId: string) => void;
  readonly onUpsertStateField: (fieldKey: string, schema: StateFieldSchema | null) => void;
  readonly onRemoveStateFieldKey: (fieldKey: string) => void;
  readonly onSetInitialStateMerge: (initialStateMerge: JsonObject | undefined) => void;
  readonly onAddInclude: (depId: LayerId) => boolean;
  readonly onRemoveInclude: (depId: LayerId) => void;
  readonly onMoveInclude: (depId: LayerId, direction: 'up' | 'down') => void;
  readonly onSetCapabilityMode: (capId: string, mode: CapabilityTriState) => void;
  readonly onSetCapabilityConfig: (capId: string, value: CapabilityConfigValue | null) => void;
  readonly onSaveLayer: () => Promise<void>;
  readonly onResetDraft: () => void;
}

function isLayerArchetype(value: string): value is LayerArchetype {
  return (ALL_LAYER_ARCHETYPES as readonly string[]).includes(value);
}

export function LayerEditorView({
  editor,
  catalog,
  activeTab,
  inheritedFolded,
  effectiveFolded,
  stateTreeDiff,
  capabilityDiffs,
  sectionDiffs,
  triggerDiffs,
  layerTitles,
  saving,
  onTabChange,
  onUpdateMeta,
  onUpsertSection,
  onMaskSection,
  onRemoveSectionKey,
  onUpsertTrigger,
  onMaskTrigger,
  onRemoveTriggerKey,
  onUpsertStateField,
  onRemoveStateFieldKey,
  onSetInitialStateMerge,
  onAddInclude,
  onRemoveInclude,
  onMoveInclude,
  onSetCapabilityMode,
  onSetCapabilityConfig,
  onSaveLayer,
  onResetDraft,
}: LayerEditorViewProps) {
  const { l10n } = useLocalization();
  const { draft, isNew, isDirty } = editor;

  const [idInputText, setIdInputText] = useState<string>(draft.id);
  const [idInputError, setIdInputError] = useState<string | null>(null);

  useEffect(() => {
    setIdInputText(draft.id);
    setIdInputError(null);
  }, [draft.id]);

  const sectionCount = Object.keys(draft.sections ?? {}).length;
  const triggerCount = Object.keys(draft.triggers ?? {}).length;
  const stateCount =
    Object.keys(draft.state?.fieldsPatch ?? {}).length +
    Object.keys(draft.state?.initialStateMerge ?? {}).length;
  const capAndIncCount =
    Object.keys(draft.capabilities ?? {}).length + (draft.includes?.length ?? 0);

  const handleIdChange = (raw: string): void => {
    setIdInputText(raw);
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      setIdInputError(formatFluentMessage(l10n, 'lanes-editor-invalid-layer-id'));
      return;
    }
    try {
      const parsed = parseLayerId(trimmed);
      setIdInputError(null);
      onUpdateMeta({ id: parsed, markCustomId: true });
    } catch {
      setIdInputError(formatFluentMessage(l10n, 'lanes-editor-invalid-layer-id'));
    }
  };

  return (
    <div data-single-layer-editor={draft.id} className="flex flex-col gap-3">
      {/* Layer Metadata Bar */}
      <section
        data-layer-metadata-bar="true"
        className="space-y-3 rounded-xl border border-border-subtle bg-surface-panel p-3.5 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-fg-primary">
              {formatFluentMessage(
                l10n,
                isNew ? 'lanes-editor-meta-heading-new' : 'lanes-editor-meta-heading-edit',
              )}
            </span>
            <Badge variant={isDirty ? 'warning' : 'success'}>
              {formatFluentMessage(
                l10n,
                isDirty ? 'lanes-studio-unsaved-badge' : 'lanes-studio-saved-badge',
              )}
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button variant="ghost" size="sm" disabled={!isDirty} onClick={onResetDraft}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-editor-reset-btn')}</span>
            </Button>

            <Button
              variant="default"
              size="sm"
              disabled={saving || draft.title.trim().length === 0 || idInputError !== null}
              onClick={() => {
                void onSaveLayer();
              }}
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {saving
                  ? formatFluentMessage(l10n, 'lanes-save-submitting')
                  : formatFluentMessage(l10n, 'lanes-editor-save-btn')}
              </span>
            </Button>
          </div>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1 sm:col-span-2">
            <label htmlFor="studio-layer-title" className="block text-[11px] text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-editor-title-label')}
            </label>
            <Input
              id="studio-layer-title"
              value={draft.title}
              onChange={(event) => onUpdateMeta({ title: event.target.value })}
              placeholder={formatFluentAttribute(l10n, 'lanes-editor-title-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'lanes-editor-title-input', 'aria-label')}
              className="h-8 text-xs"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="studio-layer-id" className="block text-[11px] text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-editor-id-label')}
            </label>
            {isNew ? (
              <Input
                id="studio-layer-id"
                value={idInputText}
                onChange={(event) => handleIdChange(event.target.value)}
                aria-label={formatFluentAttribute(l10n, 'lanes-editor-id-input', 'aria-label')}
                className="h-8 font-mono text-xs"
              />
            ) : (
              <div
                id="studio-layer-id"
                className="flex h-8 items-center rounded-md border border-border-subtle bg-surface-canvas px-2.5 font-mono text-xs text-fg-muted"
              >
                <span className="truncate">{draft.id}</span>
              </div>
            )}
          </div>

          <div className="space-y-1">
            <label htmlFor="studio-layer-version" className="block text-[11px] text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-editor-version-label')}
            </label>
            <Input
              id="studio-layer-version"
              value={draft.version}
              onChange={(event) => onUpdateMeta({ version: event.target.value })}
              aria-label={formatFluentAttribute(l10n, 'lanes-editor-version-input', 'aria-label')}
              className="h-8 font-mono text-xs"
            />
          </div>
        </div>

        {idInputError !== null && <Badge variant="danger">{idInputError}</Badge>}

        <div className="grid items-center gap-2.5 sm:grid-cols-2">
          <div className="space-y-1">
            <span className="block text-[11px] text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-editor-archetype-label')}
            </span>
            <Select
              value={draft.archetype ?? 'persona'}
              onValueChange={(next) => {
                if (isLayerArchetype(next)) {
                  onUpdateMeta({ archetype: next });
                }
              }}
            >
              <SelectTrigger
                aria-label={formatFluentMessage(l10n, 'lanes-editor-archetype-label')}
                className="h-8 text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ALL_LAYER_ARCHETYPES.map((arch) => (
                  <SelectItem key={arch} value={arch}>
                    {formatFluentMessage(l10n, archetypeLabelId(arch))}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-canvas px-3 py-2">
            <div className="min-w-0">
              <div className="font-medium text-fg-primary">
                {formatFluentMessage(l10n, 'lanes-editor-playable-label')}
              </div>
              <div className="text-[10px] text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-editor-playable-desc')}
              </div>
            </div>
            <Switch
              checked={draft.playable === true}
              aria-label={formatFluentMessage(l10n, 'lanes-editor-playable-label')}
              onCheckedChange={(checked) => onUpdateMeta({ playable: checked })}
            />
          </div>
        </div>

        <Textarea
          value={draft.summary ?? ''}
          onChange={(event) => onUpdateMeta({ summary: event.target.value })}
          placeholder={formatFluentAttribute(l10n, 'lanes-editor-summary-input', 'placeholder')}
          aria-label={formatFluentAttribute(l10n, 'lanes-editor-summary-input', 'aria-label')}
          rows={2}
          className="text-xs"
        />
      </section>

      {/* 4 Homomorphic Primitive Tabs */}
      <section className="rounded-xl border border-border-subtle bg-surface-panel p-3.5">
        <Tabs
          value={activeTab}
          onValueChange={(next) => {
            if (
              next === 'sections' ||
              next === 'triggers' ||
              next === 'state' ||
              next === 'capabilities'
            ) {
              onTabChange(next);
            }
          }}
        >
          <TabsList className="w-full justify-start overflow-x-auto">
            <TabsTrigger value="sections" data-primitive-tab="sections">
              <Anchor className="h-3.5 w-3.5 text-lane-pinned" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-prim-tab-sections')}</span>
              <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                {sectionCount}
              </Badge>
            </TabsTrigger>
            <TabsTrigger value="triggers" data-primitive-tab="triggers">
              <Sparkles className="h-3.5 w-3.5 text-lane-ephemeral" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-prim-tab-triggers')}</span>
              <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                {triggerCount}
              </Badge>
            </TabsTrigger>
            <TabsTrigger value="state" data-primitive-tab="state">
              <Database className="h-3.5 w-3.5 text-lane-ledger" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-prim-tab-state')}</span>
              <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                {stateCount}
              </Badge>
            </TabsTrigger>
            <TabsTrigger value="capabilities" data-primitive-tab="capabilities">
              <Cpu className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-prim-tab-capabilities')}</span>
              <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                {capAndIncCount}
              </Badge>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="sections" className="pt-2">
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

          <TabsContent value="triggers" className="pt-2">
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

          <TabsContent value="state" className="pt-2">
            <StateEditor
              draft={draft}
              hasEffectiveState={effectiveFolded.hasStateTracking}
              stateTreeDiff={stateTreeDiff}
              {...(layerTitles !== undefined ? { layerTitles } : {})}
              {...(inheritedFolded.stateContract !== undefined
                ? { inheritedStateContract: inheritedFolded.stateContract }
                : {})}
              onUpsertStateField={onUpsertStateField}
              onRemoveStateFieldKey={onRemoveStateFieldKey}
              onSetInitialStateMerge={onSetInitialStateMerge}
            />
          </TabsContent>

          <TabsContent value="capabilities" className="pt-2">
            <CapabilitiesEditor
              draft={draft}
              catalog={catalog}
              inheritedCapabilities={inheritedFolded.capabilities}
              capabilityDiffs={capabilityDiffs}
              {...(layerTitles !== undefined ? { layerTitles } : {})}
              onAddInclude={onAddInclude}
              onRemoveInclude={onRemoveInclude}
              onMoveInclude={onMoveInclude}
              onSetCapabilityMode={onSetCapabilityMode}
              onSetCapabilityConfig={onSetCapabilityConfig}
            />
          </TabsContent>
        </Tabs>
      </section>
    </div>
  );
}
