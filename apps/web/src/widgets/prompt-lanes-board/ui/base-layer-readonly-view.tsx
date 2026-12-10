import { type ReactLocalization, useLocalization } from '@fluent/react';
import {
  BUILTIN_CAPABILITY_IDS,
  isPlainObject,
  type LayerId,
  type PromptLayerDef,
  readCastCapability,
  readOpeningsCapability,
} from '@virtualism/shared';
import {
  Anchor,
  Code2,
  Database,
  ExternalLink,
  Folder,
  Lock,
  Sparkles,
  Table2,
  Users,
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
import { readMultiActorMaxTurns } from '../model/capability-editors.ts';
import { resolveLayerKind } from '../model/folder-tags.ts';
import type { StudioPrimitiveKey } from '../model/geometric-matrix.ts';
import { resolveLayerDisplayTitle } from '../model/tree-diff.ts';
import { ExpandablePromptBody } from './expandable-prompt-body.tsx';

export interface BaseLayerReadonlyViewProps {
  readonly layer: PromptLayerDef;
  readonly activeTab: StudioPrimitiveKey;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly onTabChange: (tab: StudioPrimitiveKey) => void;
  readonly onOpenStandalone: (layerId: LayerId) => void;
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

function resolveCapabilityLabel(l10n: ReactLocalization, capId: string): string {
  switch (capId) {
    case BUILTIN_CAPABILITY_IDS.dramaXml:
      return formatFluentMessage(l10n, 'lanes-cap-drama-xml-label');
    case BUILTIN_CAPABILITY_IDS.mechanics:
      return formatFluentMessage(l10n, 'lanes-cap-mechanics-label');
    case BUILTIN_CAPABILITY_IDS.a2ui:
      return formatFluentMessage(l10n, 'lanes-cap-a2ui-label');
    case BUILTIN_CAPABILITY_IDS.multiActor:
      return formatFluentMessage(l10n, 'lanes-cap-multi-actor-label');
    case BUILTIN_CAPABILITY_IDS.cast:
      return formatFluentMessage(l10n, 'lanes-cap-cast-label');
    case BUILTIN_CAPABILITY_IDS.openings:
      return formatFluentMessage(l10n, 'lanes-cap-openings-label');
    default:
      return capId;
  }
}

/**
 * Read-only inspector for underneath base stack layers (`focus.kind === 'base'`).
 * Mirrors the exact 5-tab layout (`提示词 | 触发词 | 状态与数据 | 角色与开场 | 脚本与高级`)
 * while protecting shared bricks from accidental edits.
 */
export function BaseLayerReadonlyView({
  layer,
  activeTab,
  layerTitles,
  onTabChange,
  onOpenStandalone,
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

  const advancedCapEntries = Object.entries(layer.capabilities ?? {}).filter(
    ([capId]) => capId !== BUILTIN_CAPABILITY_IDS.cast && capId !== BUILTIN_CAPABILITY_IDS.openings,
  );
  const scriptEntries = Object.entries(layer.scripts ?? {});
  const kind = resolveLayerKind(layer);
  const isRecipe = kind === 'vrecipe';

  const castData = useMemo(() => readCastCapability(layer.capabilities), [layer.capabilities]);
  const castActors = Object.values(castData.actors);
  const openingsList = useMemo(
    () => readOpeningsCapability(layer.capabilities),
    [layer.capabilities],
  );
  const multiActorMax = readMultiActorMaxTurns(layer.capabilities);

  const castTabCount =
    castActors.length + openingsList.length + (castData.playerPersona !== undefined ? 1 : 0);
  const advancedTabCount =
    advancedCapEntries.length +
    scriptEntries.length +
    (layer.sandboxUi !== undefined && layer.sandboxUi !== null ? 1 : 0);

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
      </section>

      {/* 5 Read-Only Content Tabs */}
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
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-mono font-semibold text-fg-primary">
                          {patch.title ?? secId}
                        </span>
                        <Badge variant="muted" className="font-mono text-[10px]">
                          #{patch.order ?? 500}
                        </Badge>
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
                      <div className="flex flex-wrap items-center gap-1.5">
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
                        <Badge variant="muted" className="font-mono text-[10px]">
                          #{patch.order ?? 500}
                        </Badge>
                        {patch.actor !== undefined && (
                          <Badge variant="muted" className="font-mono text-[10px]">
                            {patch.actor}
                          </Badge>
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
                            <div className="flex flex-wrap items-center gap-1.5">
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
                          <CollapsiblePanel key={tableKey} title={tableKey} defaultOpen={false}>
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

          {/* Tab 4: Read-Only Cast & Openings */}
          <TabsContent value="cast" className="space-y-2.5 pt-2.5 text-xs">
            {castActors.length === 0 &&
            castData.playerPersona === undefined &&
            openingsList.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border-subtle bg-surface-canvas/50 p-4 text-center text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-base-readonly-cast-empty')}
              </p>
            ) : (
              <div className="space-y-2.5">
                {(castActors.length > 0 || castData.playerPersona !== undefined) && (
                  <div
                    data-readonly-capability="cast"
                    className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas p-3"
                  >
                    <div className="font-semibold text-fg-primary">
                      {formatFluentMessage(l10n, 'lanes-cast-panel-heading')}
                    </div>
                    {castActors.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {castActors.map((actor) => (
                          <Badge key={actor.id} variant="muted">
                            {actor.name}
                          </Badge>
                        ))}
                      </div>
                    )}
                    {castData.playerPersona !== undefined && (
                      <div className="text-[11px] text-fg-secondary">
                        {formatFluentMessage(l10n, 'lanes-base-readonly-player-persona', {
                          name: castData.playerPersona.name,
                        })}
                      </div>
                    )}
                  </div>
                )}

                {openingsList.length > 0 && (
                  <div
                    data-readonly-capability="openings"
                    className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas p-3"
                  >
                    <div className="font-semibold text-fg-primary">
                      {formatFluentMessage(l10n, 'lanes-openings-panel-heading')}
                    </div>
                    <ul className="space-y-1.5">
                      {openingsList.map((opening) => (
                        <li
                          key={opening.id}
                          className="rounded border border-border-subtle bg-surface-panel px-2.5 py-1.5"
                        >
                          <div className="font-medium text-fg-primary">{opening.title}</div>
                          <p className="line-clamp-2 text-[11px] text-fg-muted">
                            {opening.segments.map((seg) => seg.markdown).join(' ')}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </TabsContent>

          {/* Tab 5: Read-Only Scripts, Sandbox UI & Runtime Options */}
          <TabsContent value="advanced" className="space-y-2.5 pt-2.5 text-xs">
            {advancedCapEntries.length === 0 &&
            scriptEntries.length === 0 &&
            layer.sandboxUi === undefined ? (
              <p className="rounded-lg border border-dashed border-border-subtle bg-surface-canvas/50 p-4 text-center text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-base-readonly-caps-empty')}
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
                        <Badge
                          key={scriptId}
                          variant={def === null ? 'danger' : 'accent'}
                          className="font-mono text-[10px]"
                        >
                          {scriptId}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                {layer.sandboxUi !== undefined && layer.sandboxUi !== null && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-canvas px-3 py-2">
                    <span className="font-semibold text-fg-primary">
                      {formatFluentMessage(l10n, 'lanes-sandbox-ui-heading')}
                    </span>
                    <Badge variant="accent" className="text-[10px]">
                      {layer.sandboxUi.title ??
                        formatFluentMessage(l10n, 'lanes-sandbox-ui-configured')}
                    </Badge>
                  </div>
                )}

                {advancedCapEntries.map(([capId, capVal]) => {
                  const isDisabled = capVal === false || capVal === null;
                  return (
                    <div
                      key={capId}
                      data-readonly-capability={capId}
                      className={
                        isDisabled
                          ? 'space-y-2 rounded-lg border border-status-danger/40 bg-status-danger/10 p-3'
                          : 'space-y-2 rounded-lg border border-border-subtle bg-surface-canvas p-3'
                      }
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-fg-primary">
                          {resolveCapabilityLabel(l10n, capId)}
                        </span>
                        <Badge variant={isDisabled ? 'danger' : 'success'} className="text-[10px]">
                          {formatFluentMessage(
                            l10n,
                            isDisabled
                              ? 'lanes-base-readonly-cap-disabled'
                              : 'lanes-base-readonly-cap-enabled',
                          )}
                        </Badge>
                      </div>

                      {!isDisabled && capId === BUILTIN_CAPABILITY_IDS.multiActor && (
                        <Badge variant="accent">
                          {formatFluentMessage(l10n, 'lanes-runtime-multi-actor-badge', {
                            max: multiActorMax,
                          })}
                        </Badge>
                      )}

                      {!isDisabled &&
                        capId !== BUILTIN_CAPABILITY_IDS.multiActor &&
                        isPlainObject(capVal) && (
                          <div className="max-h-52 overflow-auto">
                            <TavernJsonTree
                              data={capVal}
                              label={capId}
                              copyable={true}
                              expandTopLevel={true}
                            />
                          </div>
                        )}
                    </div>
                  );
                })}
              </div>
            )}
          </TabsContent>
        </Tabs>
      </section>
    </div>
  );
}
