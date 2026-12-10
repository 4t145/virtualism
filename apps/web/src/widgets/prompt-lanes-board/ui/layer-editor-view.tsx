import { useLocalization } from '@fluent/react';
import {
  type CapabilityConfigValue,
  type FoldedLayerComposition,
  type JsonObject,
  type LayerId,
  type LayerSectionPatch,
  type LayerTriggerPatch,
  normalizeFolderPath,
  normalizeLayerTags,
  parseLayerId,
  type RemoteLayerInputLock,
  type SandboxMechanicScriptDef,
  type SandboxPermissionsDef,
  type SandboxUiSurfaceDef,
  type StateFieldSchema,
} from '@virtualism/shared';
import {
  Anchor,
  Cpu,
  Database,
  Package,
  Play,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  cn,
  Input,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '../../../shared/ui.ts';
import type { CapabilityTriState } from '../model/capability-editors.ts';
import { resolveLayerKind } from '../model/folder-tags.ts';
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
  readonly activeTab: StudioPrimitiveKey;
  readonly inheritedFolded: FoldedLayerComposition;
  readonly effectiveFolded: FoldedLayerComposition;
  readonly stateTreeDiff: TreeDiffResult;
  readonly capabilityDiffs: readonly CapabilityDiffEntry[];
  readonly sectionDiffs: Readonly<Record<string, SectionDiffEntry>>;
  readonly triggerDiffs: Readonly<Record<string, TriggerDiffEntry>>;
  readonly existingFolders: readonly string[];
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
  readonly onSaveLayer: () => void;
  readonly onResetDraft: () => void;
}

export function LayerEditorView({
  editor,
  activeTab,
  inheritedFolded,
  effectiveFolded,
  stateTreeDiff,
  capabilityDiffs,
  sectionDiffs,
  triggerDiffs,
  existingFolders,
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
  onSaveLayer,
  onResetDraft,
}: LayerEditorViewProps) {
  const { l10n } = useLocalization();
  const { draft, isNew, isDirty } = editor;
  const kind = resolveLayerKind(draft);

  const [idInputText, setIdInputText] = useState<string>(draft.id);
  const [idInputError, setIdInputError] = useState<string | null>(null);
  const [folderInputText, setFolderInputText] = useState<string>(draft.folder ?? '');
  const [folderInputError, setFolderInputError] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState<string>('');

  useEffect(() => {
    setIdInputText(draft.id);
    setIdInputError(null);
  }, [draft.id]);

  useEffect(() => {
    setFolderInputText(draft.folder ?? '');
    setFolderInputError(null);
  }, [draft.id, draft.folder]);

  const sectionCount = Object.keys(draft.sections ?? {}).length;
  const triggerCount = Object.keys(draft.triggers ?? {}).length;
  const stateCount =
    Object.keys(draft.state?.fieldsPatch ?? {}).length +
    Object.keys(draft.state?.initialStateMerge ?? {}).length;
  const capCount =
    Object.keys(draft.capabilities ?? {}).length +
    Object.keys(draft.scripts ?? {}).length +
    Object.keys(draft.tables ?? {}).length +
    (draft.sandboxUi !== undefined && draft.sandboxUi !== null ? 1 : 0);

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

  const handleFolderChange = (raw: string): void => {
    setFolderInputText(raw);
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      setFolderInputError(null);
      onUpdateMeta({ folder: '' });
      return;
    }
    try {
      const normalized = normalizeFolderPath(trimmed);
      setFolderInputError(null);
      onUpdateMeta({ folder: normalized ?? '' });
    } catch {
      setFolderInputError(formatFluentMessage(l10n, 'lanes-editor-invalid-folder'));
    }
  };

  const handleAddTags = (raw: string): void => {
    const pieces = raw
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
    if (pieces.length === 0) {
      return;
    }
    const next = normalizeLayerTags([...(draft.tags ?? []), ...pieces]) ?? [];
    onUpdateMeta({ tags: next });
    setTagDraft('');
  };

  const handleRemoveTag = (tagToRemove: string): void => {
    const next = (draft.tags ?? []).filter((tag) => tag !== tagToRemove);
    onUpdateMeta({ tags: next });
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
              disabled={saving || idInputError !== null || folderInputError !== null}
              onClick={onSaveLayer}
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

        {/* Kind Segmented Toggle (`vlayer` | `vrecipe`) + Folder Path */}
        <div className="grid items-start gap-2.5 sm:grid-cols-2">
          <div className="space-y-1">
            <span className="block text-[11px] text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-editor-kind-label')}
            </span>
            <fieldset
              data-layer-kind-toggle="true"
              aria-label={formatFluentMessage(l10n, 'lanes-editor-kind-label')}
              className="m-0 grid grid-cols-2 gap-1 rounded-lg border border-border-subtle bg-surface-canvas p-0.5"
            >
              <button
                type="button"
                data-kind-option="vlayer"
                aria-pressed={kind === 'vlayer'}
                onClick={() => onUpdateMeta({ kind: 'vlayer' })}
                className={cn(
                  'flex h-7 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors cursor-pointer',
                  kind === 'vlayer'
                    ? 'bg-accent-primary text-accent-foreground shadow-xs'
                    : 'text-fg-secondary hover:text-fg-primary',
                )}
              >
                <Package className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="truncate">
                  {formatFluentMessage(l10n, 'lanes-editor-kind-vlayer')}
                </span>
              </button>
              <button
                type="button"
                data-kind-option="vrecipe"
                aria-pressed={kind === 'vrecipe'}
                onClick={() => onUpdateMeta({ kind: 'vrecipe' })}
                className={cn(
                  'flex h-7 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors cursor-pointer',
                  kind === 'vrecipe'
                    ? 'bg-status-success text-accent-foreground shadow-xs'
                    : 'text-fg-secondary hover:text-fg-primary',
                )}
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="truncate">
                  {formatFluentMessage(l10n, 'lanes-editor-kind-vrecipe')}
                </span>
              </button>
            </fieldset>
          </div>

          <div className="space-y-1">
            <label htmlFor="studio-layer-folder" className="block text-[11px] text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-editor-folder-label')}
            </label>
            <Input
              id="studio-layer-folder"
              data-layer-folder-input="true"
              list="studio-folder-suggestions"
              value={folderInputText}
              onChange={(event) => handleFolderChange(event.target.value)}
              placeholder={formatFluentAttribute(l10n, 'lanes-editor-folder-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'lanes-editor-folder-input', 'aria-label')}
              className="h-8 text-xs"
            />
            <datalist id="studio-folder-suggestions">
              {existingFolders.map((path) => (
                <option key={path} value={path} />
              ))}
            </datalist>
            {folderInputError !== null && <Badge variant="danger">{folderInputError}</Badge>}
          </div>
        </div>

        {/* Interactive #Tags Chip Editor */}
        <div data-layer-tags-editor="true" className="space-y-1.5">
          <label htmlFor="studio-layer-tags" className="block text-[11px] text-fg-secondary">
            {formatFluentMessage(l10n, 'lanes-editor-tags-label')}
          </label>
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-canvas px-2 py-1.5">
            {draft.tags?.map((tag) => (
              <Badge
                key={tag}
                variant="muted"
                data-draft-tag-chip={tag}
                className="gap-1 pr-1 text-[11px]"
              >
                <span>{formatFluentMessage(l10n, 'lanes-editor-tag-pill', { tag })}</span>
                <button
                  type="button"
                  data-remove-tag={tag}
                  aria-label={formatFluentAttribute(
                    l10n,
                    'lanes-editor-tag-remove-aria',
                    'aria-label',
                    { tag },
                  )}
                  onClick={() => handleRemoveTag(tag)}
                  className="rounded p-0.5 hover:bg-surface-elevated cursor-pointer"
                >
                  <X className="h-2.5 w-2.5" aria-hidden="true" />
                </button>
              </Badge>
            ))}
            <div className="flex min-w-[160px] flex-1 items-center gap-1">
              <Input
                id="studio-layer-tags"
                data-tag-draft-input="true"
                value={tagDraft}
                onChange={(event) => setTagDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ',') {
                    event.preventDefault();
                    handleAddTags(tagDraft);
                  }
                }}
                placeholder={formatFluentAttribute(l10n, 'lanes-editor-tags-input', 'placeholder')}
                aria-label={formatFluentAttribute(l10n, 'lanes-editor-tags-input', 'aria-label')}
                className="h-7 border-0 bg-transparent px-1 text-xs shadow-none focus-visible:ring-0"
              />
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 shrink-0"
                data-add-tag-btn="true"
                aria-label={formatFluentMessage(l10n, 'lanes-editor-tags-add-aria')}
                disabled={tagDraft.trim().length === 0}
                onClick={() => handleAddTags(tagDraft)}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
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
                {capCount}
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
              inheritedCapabilities={inheritedFolded.capabilities}
              effectiveFolded={effectiveFolded}
              capabilityDiffs={capabilityDiffs}
              {...(layerTitles !== undefined ? { layerTitles } : {})}
              onSetCapabilityMode={onSetCapabilityMode}
              onSetCapabilityConfig={onSetCapabilityConfig}
              onPromoteToRecipe={onPromoteToRecipe}
              onUpsertScript={onUpsertScript}
              onMaskScript={onMaskScript}
              onRemoveScriptKey={onRemoveScriptKey}
              onUpsertTable={onUpsertTable}
              onMaskTable={onMaskTable}
              onRemoveTableKey={onRemoveTableKey}
              onSetSandboxUi={onSetSandboxUi}
              onSetPermissions={onSetPermissions}
              onSetRemoteInput={onSetRemoteInput}
            />
          </TabsContent>
        </Tabs>
      </section>
    </div>
  );
}
