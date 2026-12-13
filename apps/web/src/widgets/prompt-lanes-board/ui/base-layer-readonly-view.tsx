import { useLocalization } from '@fluent/react';
import {
  foldLayerStack,
  formatScriptMention,
  formatSectionMention,
  formatStateFieldMention,
  formatTableMention,
  formatTriggerMention,
  formatUiMention,
  type LayerId,
  type PromptLayerDef,
  type SandboxUiSurfaceDef,
} from '@virtualism/shared';
import {
  Anchor,
  Code2,
  CopyPlus,
  Database,
  ExternalLink,
  Folder,
  LayoutPanelTop,
  Lock,
  PackagePlus,
  Puzzle,
  Sparkles,
  Table2,
} from 'lucide-react';
import { useMemo } from 'react';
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
} from '../../../shared/ui.ts';
import { resolveLayerKind } from '../model/folder-tags.ts';
import type { StudioPrimitiveKey } from '../model/geometric-matrix.ts';
import { resolveLayerDisplayTitle } from '../model/tree-diff.ts';
import { AiReferenceButton } from './ai-reference-button.tsx';
import { CapabilitiesHostEditor } from './editors/capabilities-host-editor.tsx';
import { ExpandablePromptBody } from './expandable-prompt-body.tsx';
import { SandboxPreviewWorkbench } from './sandbox-preview-workbench.tsx';
import { SectionPositionBadges } from './section-position-badges.tsx';

export interface BaseLayerReadonlyViewProps {
  readonly layer: PromptLayerDef;
  readonly projectId?: LayerId;
  readonly activeTab: StudioPrimitiveKey;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  /** True when the active workspace root is a Project that can fork this dependency locally. */
  readonly canForkIntoProject?: boolean;
  readonly onTabChange: (tab: StudioPrimitiveKey) => void;
  readonly onForkIntoProject?: (layerId: LayerId) => Promise<void>;
  readonly onSaveAsModule?: (layer: PromptLayerDef) => void;
  readonly onOpenStandalone: (layerId: LayerId) => void;
  readonly onOpenFullFrontendPreview?: (surface: SandboxUiSurfaceDef) => void;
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
 * Read-only inspector for external Shared Library / Recipe dependencies (`focus.kind === 'base'`).
 * Mirrors the exact 5 universal tabs (`提示词 | 触发词 | 状态与数据 | 脚本与界面 | 扩展能力`),
 * offering 1-click "Fork into Project to Edit" + "Open Shared Library Source ↗".
 */
export function BaseLayerReadonlyView({
  layer,
  projectId,
  activeTab,
  layerTitles,
  canForkIntoProject = false,
  onTabChange,
  onForkIntoProject,
  onSaveAsModule,
  onOpenStandalone,
  onOpenFullFrontendPreview,
  onReferenceInAiChat,
}: BaseLayerReadonlyViewProps) {
  const { l10n } = useLocalization();

  const sectionEntries = Object.entries(layer.sections ?? {});
  const triggerEntries = Object.entries(layer.triggers ?? {});
  const stateFieldEntries = Object.entries(layer.state?.fieldsPatch ?? {});
  const initialStateMerge = layer.state?.initialStateMerge;
  const hasInitialState =
    initialStateMerge !== undefined && Object.keys(initialStateMerge).length > 0;
  const tableEntries = Object.entries(layer.tables ?? {});
  const stateTabCount =
    stateFieldEntries.length +
    (initialStateMerge !== undefined ? Object.keys(initialStateMerge).length : 0) +
    tableEntries.length;

  const scriptEntries = Object.entries(layer.scripts ?? {});
  const scriptsTabCount =
    scriptEntries.length + (layer.sandboxUi !== undefined && layer.sandboxUi !== null ? 1 : 0);
  const capEntries = Object.entries(layer.capabilities ?? {});
  const kind = resolveLayerKind(layer);
  const isRecipe = kind === 'vrecipe';
  const singleFolded = useMemo(() => foldLayerStack([layer]), [layer]);

  return (
    <div data-base-layer-readonly-view={layer.id} className="flex flex-col gap-3">
      {/* Top Read-Only Protection Banner */}
      <section
        data-base-readonly-banner={layer.id}
        className="space-y-2 rounded-xl border border-status-warning/50 bg-status-warning/10 p-3.5 text-xs"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 shrink-0 text-status-warning" aria-hidden="true" />
              <span className="font-semibold text-fg-primary">
                {formatFluentMessage(l10n, 'lanes-base-readonly-title', {
                  title: layer.title.trim() || layer.id,
                })}
              </span>
              <Badge variant={isRecipe ? 'success' : 'muted'} className="px-1.5 py-0 text-[10px]">
                {formatFluentMessage(
                  l10n,
                  isRecipe ? 'lanes-studio-kind-short-vrecipe' : 'lanes-studio-kind-short-vlayer',
                )}
              </Badge>
              {layer.folder !== undefined && (
                <Badge variant="muted" className="gap-1 px-1.5 py-0 font-mono text-[10px]">
                  <Folder className="h-2.5 w-2.5 text-accent-primary" aria-hidden="true" />
                  <span>{layer.folder}</span>
                </Badge>
              )}
              {layer.tags?.map((tag) => (
                <Badge key={tag} variant="muted" className="px-1.5 py-0 text-[10px]">
                  {formatFluentMessage(l10n, 'lanes-editor-tag-pill', { tag })}
                </Badge>
              ))}
            </div>

            <p className="text-[11px] leading-relaxed text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-base-readonly-desc')}
            </p>

            {layer.summary !== undefined && layer.summary.trim().length > 0 && (
              <p className="rounded-md border border-border-subtle bg-surface-canvas/70 px-2.5 py-1.5 text-[11px] text-fg-secondary">
                {layer.summary}
              </p>
            )}

            {layer.includes !== undefined && layer.includes.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px] text-fg-muted">
                <span>{formatFluentMessage(l10n, 'lanes-base-readonly-includes-label')}</span>
                {layer.includes.map((depId) => (
                  <Badge key={depId} variant="muted" className="text-[10px]">
                    {resolveLayerDisplayTitle(depId, layerTitles)}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {canForkIntoProject && onForkIntoProject !== undefined && (
              <Button
                variant="default"
                size="sm"
                className="shrink-0"
                data-fork-base-into-project={layer.id}
                onClick={() => {
                  void onForkIntoProject(layer.id);
                }}
              >
                <CopyPlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-base-readonly-fork-btn')}</span>
              </Button>
            )}

            {onSaveAsModule !== undefined && (
              <Button
                variant="outline"
                size="sm"
                className="shrink-0"
                data-save-base-as-module={layer.id}
                onClick={() => onSaveAsModule(layer)}
              >
                <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-base-readonly-save-module-btn')}</span>
              </Button>
            )}

            <Button
              variant="secondary"
              size="sm"
              className="shrink-0"
              data-open-base-standalone={layer.id}
              onClick={() => onOpenStandalone(layer.id)}
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-base-readonly-open-btn')}</span>
            </Button>
          </div>
        </div>
      </section>

      {/* 5 Read-Only Universal Tabs */}
      <section className="rounded-xl border border-border-subtle bg-surface-panel p-3.5">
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
              {sectionEntries.length > 0 && (
                <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                  {sectionEntries.length}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="triggers" data-primitive-tab="triggers">
              <Sparkles className="h-3.5 w-3.5 text-lane-ephemeral" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-prim-tab-triggers')}</span>
              {triggerEntries.length > 0 && (
                <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                  {triggerEntries.length}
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
              {capEntries.length > 0 && (
                <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                  {capEntries.length}
                </Badge>
              )}
            </TabsTrigger>
          </TabsList>

          {/* Tab 1: Read-Only Prompts */}
          <TabsContent value="sections" className="space-y-2 pt-2.5 text-xs">
            {sectionEntries.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border-subtle bg-surface-canvas/50 p-4 text-center text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-base-readonly-sections-empty')}
              </p>
            ) : (
              <ul className="space-y-2">
                {sectionEntries.map(([secId, patch]) => {
                  if (patch === null) {
                    return (
                      <li
                        key={secId}
                        data-readonly-section={secId}
                        className="flex items-center gap-2 rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2"
                      >
                        <Badge variant="danger" className="font-mono">
                          ✕
                        </Badge>
                        <span className="truncate font-mono text-fg-primary line-through">
                          {secId}
                        </span>
                        <span className="text-[11px] text-status-danger">
                          {formatFluentMessage(l10n, 'lanes-diff-deleted-card-badge')}
                        </span>
                      </li>
                    );
                  }
                  const mode = patch.mode ?? 'replace';
                  return (
                    <li
                      key={secId}
                      data-readonly-section={secId}
                      className="space-y-1.5 rounded-lg border border-border-subtle bg-surface-canvas p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <span className="truncate font-mono font-semibold text-fg-primary">
                            {patch.title ?? secId}
                          </span>
                          <SectionPositionBadges
                            {...(patch.slot !== undefined ? { slot: patch.slot } : {})}
                            {...(patch.order !== undefined ? { legacyOrder: patch.order } : {})}
                            {...(patch.before !== undefined ? { before: patch.before } : {})}
                            {...(patch.after !== undefined ? { after: patch.after } : {})}
                          />
                          <Badge
                            variant={mode === 'replace' ? 'accent' : 'warning'}
                            className="text-[10px]"
                          >
                            {formatFluentMessage(
                              l10n,
                              mode === 'append'
                                ? 'lanes-prov-action-append'
                                : mode === 'prepend'
                                  ? 'lanes-prov-action-prepend'
                                  : 'lanes-prov-action-replace',
                            )}
                          </Badge>
                          {patch.actor !== undefined && (
                            <Badge variant="muted" className="font-mono text-[10px]">
                              {patch.actor}
                            </Badge>
                          )}
                        </div>
                        {onReferenceInAiChat !== undefined && (
                          <AiReferenceButton
                            mention={formatSectionMention(secId, layer.id)}
                            onReference={onReferenceInAiChat}
                          />
                        )}
                      </div>
                      {patch.title !== undefined && patch.title !== secId && (
                        <div className="font-mono text-[11px] text-fg-muted">{secId}</div>
                      )}
                      <ExpandablePromptBody content={patch.content} />
                    </li>
                  );
                })}
              </ul>
            )}
          </TabsContent>

          {/* Tab 2: Read-Only Triggers */}
          <TabsContent value="triggers" className="space-y-2 pt-2.5 text-xs">
            {triggerEntries.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border-subtle bg-surface-canvas/50 p-4 text-center text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-base-readonly-triggers-empty')}
              </p>
            ) : (
              <ul className="space-y-2">
                {triggerEntries.map(([trigId, patch]) => {
                  if (patch === null) {
                    return (
                      <li
                        key={trigId}
                        data-readonly-trigger={trigId}
                        className="flex items-center gap-2 rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2"
                      >
                        <Badge variant="danger" className="font-mono">
                          ✕
                        </Badge>
                        <span className="truncate font-mono text-fg-primary line-through">
                          {trigId}
                        </span>
                        <span className="text-[11px] text-status-danger">
                          {formatFluentMessage(l10n, 'lanes-diff-deleted-card-badge')}
                        </span>
                      </li>
                    );
                  }
                  const channel = patch.channel ?? 'lore';
                  return (
                    <li
                      key={trigId}
                      data-readonly-trigger={trigId}
                      className="space-y-1.5 rounded-lg border border-border-subtle bg-surface-canvas p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <span className="truncate font-mono font-semibold text-fg-primary">
                            {trigId}
                          </span>
                          <Badge variant={channel === 'rule' ? 'warning' : 'accent'}>
                            {formatFluentMessage(
                              l10n,
                              channel === 'rule'
                                ? 'lanes-trigger-channel-rule'
                                : 'lanes-trigger-channel-lore',
                            )}
                          </Badge>
                          {patch.actor !== undefined && (
                            <Badge variant="muted" className="font-mono text-[10px]">
                              {patch.actor}
                            </Badge>
                          )}
                        </div>
                        {onReferenceInAiChat !== undefined && (
                          <AiReferenceButton
                            mention={formatTriggerMention(trigId, layer.id)}
                            onReference={onReferenceInAiChat}
                          />
                        )}
                      </div>

                      <div className="flex flex-wrap gap-1">
                        {patch.guard !== undefined && patch.guard !== null && (
                          <Badge variant="warning" className="font-mono text-[11px]">
                            {formatFluentMessage(l10n, 'lanes-tier2-when-badge', {
                              when: patch.guard,
                            })}
                          </Badge>
                        )}
                        {patch.anchors !== undefined && patch.anchors.length > 0 && (
                          <Badge variant="muted">
                            {formatFluentMessage(l10n, 'lanes-tier2-keywords-badge', {
                              keywords: patch.anchors.join(', '),
                            })}
                          </Badge>
                        )}
                        {patch.lifecycle?.stickyTurns !== undefined && (
                          <Badge variant="accent">
                            {formatFluentMessage(l10n, 'lanes-tier2-sticky-badge', {
                              sticky: patch.lifecycle.stickyTurns,
                            })}
                          </Badge>
                        )}
                        {patch.lifecycle?.cooldownTurns !== undefined && (
                          <Badge variant="muted">
                            {formatFluentMessage(l10n, 'lanes-tier2-cooldown-badge', {
                              cooldown: patch.lifecycle.cooldownTurns,
                            })}
                          </Badge>
                        )}
                      </div>

                      {patch.cue !== undefined && patch.cue !== null && (
                        <p className="rounded bg-surface-panel/70 px-2 py-1 text-[11px] italic text-fg-muted">
                          {formatFluentMessage(l10n, 'lanes-trigger-cue-preview', {
                            cue: patch.cue,
                          })}
                        </p>
                      )}

                      {patch.content !== undefined && (
                        <ExpandablePromptBody content={patch.content} />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </TabsContent>

          {/* Tab 3: Read-Only State & Static Tables */}
          <TabsContent value="state" className="space-y-3 pt-2.5 text-xs">
            {stateFieldEntries.length === 0 && !hasInitialState && tableEntries.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border-subtle bg-surface-canvas/50 p-4 text-center text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-base-readonly-state-empty')}
              </p>
            ) : (
              <>
                {stateFieldEntries.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="font-semibold text-fg-primary">
                      {formatFluentMessage(l10n, 'lanes-base-readonly-schema-fields')}
                    </div>
                    <ul className="space-y-1.5">
                      {stateFieldEntries.map(([fieldKey, schema]) => {
                        if (schema === null) {
                          return (
                            <li
                              key={fieldKey}
                              data-readonly-state-field={fieldKey}
                              className="flex items-center gap-2 rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2"
                            >
                              <Badge variant="danger" className="font-mono">
                                ✕
                              </Badge>
                              <span className="font-mono text-fg-primary line-through">
                                {fieldKey}
                              </span>
                            </li>
                          );
                        }
                        return (
                          <li
                            key={fieldKey}
                            data-readonly-state-field={fieldKey}
                            className="space-y-0.5 rounded-lg border border-border-subtle bg-surface-canvas px-3 py-2"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                <span className="font-mono font-semibold text-fg-primary">
                                  {fieldKey}
                                </span>
                                <Badge variant="muted" className="font-mono text-[10px]">
                                  {schema.kind}
                                </Badge>
                                <Badge
                                  variant={schema.visibility === 'secret' ? 'warning' : 'muted'}
                                  className="text-[10px]"
                                >
                                  {formatFluentMessage(
                                    l10n,
                                    schema.visibility === 'secret'
                                      ? 'lanes-state-visibility-secret'
                                      : 'lanes-state-visibility-public',
                                  )}
                                </Badge>
                                {(schema.kind === 'integer' || schema.kind === 'number') &&
                                  (schema.min !== undefined || schema.max !== undefined) && (
                                    <Badge variant="muted" className="font-mono text-[10px]">
                                      {`${schema.min ?? '−∞'}..${schema.max ?? '+∞'}`}
                                    </Badge>
                                  )}
                              </div>
                              {onReferenceInAiChat !== undefined && (
                                <AiReferenceButton
                                  mention={formatStateFieldMention(fieldKey, layer.id)}
                                  onReference={onReferenceInAiChat}
                                />
                              )}
                            </div>
                            {schema.kind !== 'object' && schema.description !== undefined && (
                              <p className="text-[11px] text-fg-muted">{schema.description}</p>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {hasInitialState && initialStateMerge !== undefined && (
                  <div className="space-y-1.5 rounded-lg border border-border-subtle bg-surface-canvas p-3">
                    <div className="font-semibold text-fg-primary">
                      {formatFluentMessage(l10n, 'lanes-base-readonly-initial-state')}
                    </div>
                    <div data-readonly-initial-state="true" className="max-h-72 overflow-auto">
                      <TavernJsonTree
                        data={initialStateMerge}
                        label={formatFluentMessage(l10n, 'lanes-base-readonly-initial-state')}
                        copyable={true}
                        expandTopLevel={true}
                      />
                    </div>
                  </div>
                )}

                {tableEntries.length > 0 && (
                  <div className="space-y-1.5 border-t border-border-subtle pt-3">
                    <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
                      <Table2 className="h-3.5 w-3.5 text-lane-ledger" aria-hidden="true" />
                      <span>{formatFluentMessage(l10n, 'lanes-sandbox-tables-heading')}</span>
                    </div>
                    <div className="space-y-2">
                      {tableEntries.map(([tableKey, val]) =>
                        val === null ? (
                          <div
                            key={tableKey}
                            className="flex items-center gap-2 rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2"
                          >
                            <Badge variant="danger" className="font-mono">
                              ✕
                            </Badge>
                            <span className="font-mono line-through">{tableKey}</span>
                          </div>
                        ) : (
                          <CollapsiblePanel
                            key={tableKey}
                            title={tableKey}
                            defaultOpen={false}
                            {...(onReferenceInAiChat !== undefined
                              ? {
                                  headerActions: (
                                    <AiReferenceButton
                                      mention={formatTableMention(tableKey, layer.id)}
                                      onReference={onReferenceInAiChat}
                                    />
                                  ),
                                }
                              : {})}
                          >
                            <div className="max-h-48 overflow-auto">
                              <TavernJsonTree
                                data={val}
                                label={tableKey}
                                copyable={true}
                                expandTopLevel={true}
                              />
                            </div>
                          </CollapsiblePanel>
                        ),
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </TabsContent>

          {/* Tab 4: Read-Only Scripts & Custom UI */}
          <TabsContent value="scripts" className="space-y-2.5 pt-2.5 text-xs">
            {scriptEntries.length === 0 &&
            (layer.sandboxUi === undefined || layer.sandboxUi === null) ? (
              <p className="rounded-lg border border-dashed border-border-subtle bg-surface-canvas/50 p-4 text-center text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-base-readonly-scripts-empty')}
              </p>
            ) : (
              <div className="space-y-2">
                {scriptEntries.length > 0 && (
                  <div className="space-y-1.5 rounded-lg border border-border-subtle bg-surface-canvas p-3">
                    <div className="font-semibold text-fg-primary">
                      {formatFluentMessage(l10n, 'lanes-sandbox-scripts-heading')}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {scriptEntries.map(([scriptId, def]) => (
                        <span key={scriptId} className="inline-flex items-center gap-0.5">
                          <Badge
                            variant={def === null ? 'danger' : 'accent'}
                            className="font-mono text-[10px]"
                          >
                            {scriptId}
                          </Badge>
                          {def !== null && onReferenceInAiChat !== undefined && (
                            <AiReferenceButton
                              mention={formatScriptMention(scriptId, layer.id)}
                              onReference={onReferenceInAiChat}
                              className="h-5 w-5"
                            />
                          )}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {layer.sandboxUi !== undefined && layer.sandboxUi !== null && (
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
                          mention={formatUiMention(layer.id)}
                          onReference={onReferenceInAiChat}
                        />
                      </div>
                    )}
                    <SandboxPreviewWorkbench
                      surface={layer.sandboxUi}
                      folded={singleFolded}
                      {...(projectId !== undefined ? { projectId } : { projectId: layer.id })}
                      worldTitle={layer.title}
                      {...(onOpenFullFrontendPreview !== undefined
                        ? { onExpandFullPreview: onOpenFullFrontendPreview }
                        : {})}
                    />
                  </div>
                )}
              </div>
            )}
          </TabsContent>

          {/* Tab 5: Read-Only Dynamic Capabilities Host */}
          <TabsContent value="capabilities" className="pt-2.5">
            <CapabilitiesHostEditor
              draft={layer}
              {...(projectId !== undefined ? { projectId } : {})}
              inheritedCapabilities={{}}
              effectiveFolded={singleFolded}
              {...(layerTitles !== undefined ? { layerTitles } : {})}
              readOnly={true}
              {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
            />
          </TabsContent>
        </Tabs>
      </section>
    </div>
  );
}
