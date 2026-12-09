import { useLocalization } from '@fluent/react';
import { assertNever, type LayerId, type PromptLayerDef } from '@virtualism/shared';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  CircleSlash,
  Layers,
  PackagePlus,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Button, cn, Input } from '../../../shared/ui.ts';
import {
  archetypeLabelId,
  CATALOG_FILTER_OPTIONS,
  type CatalogFilterKey,
  matchesCatalogFilter,
} from '../model/archetypes.ts';
import {
  computeLayerOccupancy,
  type FourDotOccupancy,
  type GeometricOperator,
  type StackTreeNode,
} from '../model/geometric-matrix.ts';
import {
  DRAFT_TWEAK_LAYER_ID,
  type EditingRecipeMeta,
  type StudioFocusMode,
} from '../model/layer-algebra-store.ts';

export interface StackWorkbenchPaneProps {
  readonly catalog: readonly PromptLayerDef[];
  readonly entryLayerIds: readonly LayerId[];
  readonly stackTree: readonly StackTreeNode[];
  readonly linearizedCount: number;
  readonly hasDraftChanges: boolean;
  readonly focus: StudioFocusMode;
  readonly editingRecipe?: EditingRecipeMeta;
  readonly isEditingRecipeDirty: boolean;
  readonly deletingLayerId: LayerId | null;
  readonly onSelectFolded: () => void;
  readonly onSelectLayerForEdit: (layerId: LayerId) => void;
  readonly onPushLayer: (layerId: LayerId) => void;
  readonly onRemoveLayer: (layerId: LayerId) => void;
  readonly onMoveLayer: (layerId: LayerId, direction: 'up' | 'down') => void;
  readonly onClearStack: () => void;
  readonly onResetDraftTweaks: () => void;
  readonly onDeleteLayer: (layer: PromptLayerDef) => Promise<void>;
}

function operatorSymbol(op: GeometricOperator): string {
  switch (op) {
    case 'opaque':
      return '●';
    case 'blend':
      return '◐';
    case 'cutout':
      return '✕';
    case 'transparent':
      return '·';
    default:
      return assertNever(op);
  }
}

function operatorClassName(op: GeometricOperator): string {
  switch (op) {
    case 'opaque':
      return 'text-accent-primary';
    case 'blend':
      return 'text-lane-ledger';
    case 'cutout':
      return 'text-status-danger';
    case 'transparent':
      return 'text-fg-muted/60';
    default:
      return assertNever(op);
  }
}

function FourDotStrip({ occupancy }: Readonly<{ occupancy: FourDotOccupancy }>) {
  const { l10n } = useLocalization();
  const dots: readonly {
    readonly key: 'sections' | 'triggers' | 'state' | 'capabilities';
    readonly op: GeometricOperator;
    readonly titleKey: string;
  }[] = [
    { key: 'sections', op: occupancy.sections, titleKey: 'lanes-dot-sections-title' },
    { key: 'triggers', op: occupancy.triggers, titleKey: 'lanes-dot-triggers-title' },
    { key: 'state', op: occupancy.state, titleKey: 'lanes-dot-state-title' },
    { key: 'capabilities', op: occupancy.capabilities, titleKey: 'lanes-dot-capabilities-title' },
  ];

  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[11px] leading-none">
      {dots.map((dot) => (
        <span
          key={dot.key}
          data-occupancy-dot={dot.key}
          data-occupancy-op={dot.op}
          title={formatFluentMessage(l10n, dot.titleKey)}
          className={cn('inline-block w-2.5 text-center', operatorClassName(dot.op))}
        >
          {operatorSymbol(dot.op)}
        </span>
      ))}
    </span>
  );
}

interface StackTreeBranchProps {
  readonly node: StackTreeNode;
  readonly entryLayerIds: readonly LayerId[];
  readonly focus: StudioFocusMode;
  readonly hasDraftChanges: boolean;
  readonly isTopExplicit: boolean;
  readonly collapsedKeys: ReadonlySet<string>;
  readonly onToggleCollapse: (treeKey: string) => void;
  readonly onSelectLayerForEdit: (layerId: LayerId) => void;
  readonly onMoveLayer: (layerId: LayerId, direction: 'up' | 'down') => void;
  readonly onRemoveLayer: (layerId: LayerId) => void;
}

function StackTreeBranch({
  node,
  entryLayerIds,
  focus,
  hasDraftChanges,
  isTopExplicit,
  collapsedKeys,
  onToggleCollapse,
  onSelectLayerForEdit,
  onMoveLayer,
  onRemoveLayer,
}: StackTreeBranchProps) {
  const { l10n } = useLocalization();
  const hasChildren = node.children.length > 0;
  const isCollapsed = collapsedKeys.has(node.treeKey);
  const isSelected = focus.kind === 'layer' && !focus.isNew && focus.layerId === node.layerId;
  const explicitIdx = node.isExplicit ? entryLayerIds.indexOf(node.layerId) : -1;
  const canMoveUp = node.isExplicit && explicitIdx < entryLayerIds.length - 1;
  const canMoveDown = node.isExplicit && explicitIdx > 0;
  const indentPadding = Math.min(node.depth, 4) * 14;

  return (
    <li
      data-stack-layer-id={node.layerId}
      data-stack-layer-role={node.isExplicit ? 'explicit' : 'included'}
      data-stack-depth={node.depth}
      className="space-y-1"
    >
      <div
        style={indentPadding > 0 ? { marginLeft: `${indentPadding}px` } : undefined}
        className={cn(
          'flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs transition-colors',
          isSelected
            ? 'border-accent-primary bg-accent-primary/15 text-fg-primary'
            : node.isExplicit
              ? 'border-border-subtle bg-surface-canvas text-fg-primary hover:border-border-strong'
              : 'border-border-subtle/70 border-l-2 border-l-border-strong bg-surface-canvas/55 text-fg-secondary hover:border-border-strong',
        )}
      >
        {hasChildren ? (
          <button
            type="button"
            data-tree-toggle={node.layerId}
            aria-expanded={!isCollapsed}
            aria-label={formatFluentAttribute(l10n, 'lanes-tree-toggle-aria', 'aria-label', {
              title: node.title,
            })}
            onClick={() => onToggleCollapse(node.treeKey)}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-fg-muted hover:bg-surface-elevated hover:text-fg-primary cursor-pointer"
          >
            {isCollapsed ? (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        ) : (
          <span className="h-5 w-3 shrink-0" aria-hidden="true" />
        )}

        <button
          type="button"
          data-select-layer={node.layerId}
          aria-current={isSelected ? 'true' : undefined}
          onClick={() => onSelectLayerForEdit(node.layerId)}
          className="flex min-w-0 flex-1 flex-col gap-0.5 text-left cursor-pointer"
        >
          <div className="flex items-center gap-1.5">
            {node.loadOrder !== null && (
              <Badge variant="muted" className="shrink-0 px-1 py-0 font-mono text-[10px]">
                #{node.loadOrder}
              </Badge>
            )}
            <span className="truncate font-medium">{node.title}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <FourDotStrip occupancy={node.occupancy} />
            {node.layer?.archetype !== undefined && (
              <span className="text-[10px] text-fg-muted">
                {formatFluentMessage(l10n, archetypeLabelId(node.layer.archetype))}
              </span>
            )}
            {isTopExplicit && !hasDraftChanges && (
              <Badge variant="success" className="px-1 py-0 text-[10px]">
                {formatFluentMessage(l10n, 'lanes-stack-top-wins')}
              </Badge>
            )}
            {node.isCyclicRef && (
              <Badge variant="danger" className="px-1 py-0 text-[10px]">
                {formatFluentMessage(l10n, 'lanes-tree-cycle-badge')}
              </Badge>
            )}
          </div>
        </button>

        {node.isExplicit && (
          <div className="flex shrink-0 items-center gap-0.5">
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              disabled={!canMoveUp}
              aria-label={formatFluentAttribute(l10n, 'lanes-stack-move-higher', 'aria-label')}
              title={formatFluentAttribute(l10n, 'lanes-stack-move-higher', 'title')}
              onClick={() => onMoveLayer(node.layerId, 'up')}
            >
              <ArrowUp className="h-3 w-3" aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              disabled={!canMoveDown}
              aria-label={formatFluentAttribute(l10n, 'lanes-stack-move-lower', 'aria-label')}
              title={formatFluentAttribute(l10n, 'lanes-stack-move-lower', 'title')}
              onClick={() => onMoveLayer(node.layerId, 'down')}
            >
              <ArrowDown className="h-3 w-3" aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              aria-label={formatFluentAttribute(l10n, 'lanes-stack-remove-layer', 'aria-label')}
              onClick={() => onRemoveLayer(node.layerId)}
            >
              <X className="h-3 w-3 text-status-danger" aria-hidden="true" />
            </Button>
          </div>
        )}
      </div>

      {hasChildren && !isCollapsed && (
        <ul className="space-y-1">
          {node.children.map((child) => (
            <StackTreeBranch
              key={child.treeKey}
              node={child}
              entryLayerIds={entryLayerIds}
              focus={focus}
              hasDraftChanges={hasDraftChanges}
              isTopExplicit={false}
              collapsedKeys={collapsedKeys}
              onToggleCollapse={onToggleCollapse}
              onSelectLayerForEdit={onSelectLayerForEdit}
              onMoveLayer={onMoveLayer}
              onRemoveLayer={onRemoveLayer}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export function StackWorkbenchPane({
  catalog,
  entryLayerIds,
  stackTree,
  linearizedCount,
  hasDraftChanges,
  focus,
  editingRecipe,
  isEditingRecipeDirty,
  deletingLayerId,
  onSelectFolded,
  onSelectLayerForEdit,
  onPushLayer,
  onRemoveLayer,
  onMoveLayer,
  onClearStack,
  onResetDraftTweaks,
  onDeleteLayer,
}: StackWorkbenchPaneProps) {
  const { l10n } = useLocalization();
  const [catalogFilter, setCatalogFilter] = useState<CatalogFilterKey>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedKeys, setCollapsedKeys] = useState<ReadonlySet<string>>(() => new Set());

  const handleToggleCollapse = (treeKey: string): void => {
    setCollapsedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(treeKey)) {
        next.delete(treeKey);
      } else {
        next.add(treeKey);
      }
      return next;
    });
  };

  const catalogLayers = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return catalog.filter((layer) => {
      if (!matchesCatalogFilter(layer, catalogFilter)) {
        return false;
      }
      if (query.length === 0) {
        return true;
      }
      return (
        layer.title.toLowerCase().includes(query) ||
        layer.id.toLowerCase().includes(query) ||
        (layer.summary?.toLowerCase().includes(query) ?? false)
      );
    });
  }, [catalog, catalogFilter, searchQuery]);

  const totalEffectiveCount = linearizedCount + (hasDraftChanges ? 1 : 0);

  return (
    <aside data-stack-workbench-pane="true" className="flex min-h-0 flex-col gap-3.5">
      {/* 1. Z Axis: Pinned ∑ Folded Selector + Collapsible includes DAG Stack */}
      <section
        data-active-stack-section="true"
        className="flex flex-col gap-2.5 rounded-xl border border-border-subtle bg-surface-panel p-3"
      >
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
              <Layers className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
              <span>
                {formatFluentMessage(l10n, 'lanes-stack-heading', {
                  count: totalEffectiveCount,
                })}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-stack-lww-hint')}
            </p>
          </div>

          {(entryLayerIds.length > 0 || hasDraftChanges) && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 shrink-0 px-2 text-xs"
              onClick={onClearStack}
            >
              <CircleSlash className="h-3 w-3" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-stack-clear-identity')}</span>
            </Button>
          )}
        </div>

        {/* Top Pinned Selector: ∑ Folded Output */}
        <button
          type="button"
          data-focus-folded="true"
          aria-pressed={focus.kind === 'folded'}
          onClick={onSelectFolded}
          className={cn(
            'flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors cursor-pointer',
            focus.kind === 'folded'
              ? 'border-accent-primary bg-accent-primary/15 text-fg-primary'
              : 'border-border-subtle bg-surface-canvas text-fg-secondary hover:border-border-strong hover:text-fg-primary',
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-accent-primary/20 text-accent-primary">
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="truncate font-semibold">
                {formatFluentMessage(l10n, 'lanes-stack-folded-selector')}
              </div>
              <div className="truncate text-[10px] text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-stack-folded-desc')}
              </div>
            </div>
          </div>
          <Badge variant="muted" className="shrink-0 font-mono text-[10px]">
            {totalEffectiveCount}
          </Badge>
        </button>

        {/* Ordered Film Stack (Top Wins -> Bottom Base) */}
        {totalEffectiveCount === 0 ? (
          <div
            data-stack-identity="true"
            className="space-y-1.5 rounded-lg border border-dashed border-border-strong bg-surface-canvas/70 p-3 text-xs"
          >
            <div className="flex items-center gap-1.5">
              <Badge variant="success" className="font-mono">
                {formatFluentMessage(l10n, 'lanes-stack-identity-badge')}
              </Badge>
              <span className="font-medium text-fg-primary">
                {formatFluentMessage(l10n, 'lanes-stack-identity-title')}
              </span>
            </div>
            <p className="text-[11px] leading-relaxed text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-stack-identity-desc')}
            </p>
          </div>
        ) : (
          <ul className="space-y-1.5" data-layer-stack-list="true">
            {hasDraftChanges && (
              <li
                data-stack-layer-id={DRAFT_TWEAK_LAYER_ID}
                data-stack-layer-role="draft"
                className="flex items-center justify-between gap-2 rounded-lg border border-accent-primary/50 bg-accent-primary/10 px-2.5 py-2 text-xs"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <Badge variant="accent" className="font-mono text-[10px]">
                    #{linearizedCount + 1}
                  </Badge>
                  <span className="truncate font-semibold text-fg-primary">
                    {formatFluentMessage(l10n, 'lanes-stack-draft-label')}
                  </span>
                  <Badge
                    variant={
                      editingRecipe !== undefined && !isEditingRecipeDirty ? 'accent' : 'warning'
                    }
                    className="text-[10px]"
                  >
                    {formatFluentMessage(
                      l10n,
                      editingRecipe !== undefined && !isEditingRecipeDirty
                        ? 'lanes-stack-draft-recipe-tag'
                        : 'lanes-stack-draft-unsaved-tag',
                    )}
                  </Badge>
                </div>

                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 shrink-0 px-1.5 text-[11px]"
                  onClick={onResetDraftTweaks}
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'lanes-stack-reset-draft')}</span>
                </Button>
              </li>
            )}

            {stackTree.map((node, idx) => (
              <StackTreeBranch
                key={node.treeKey}
                node={node}
                entryLayerIds={entryLayerIds}
                focus={focus}
                hasDraftChanges={hasDraftChanges}
                isTopExplicit={idx === 0}
                collapsedKeys={collapsedKeys}
                onToggleCollapse={handleToggleCollapse}
                onSelectLayerForEdit={onSelectLayerForEdit}
                onMoveLayer={onMoveLayer}
                onRemoveLayer={onRemoveLayer}
              />
            ))}
          </ul>
        )}
      </section>

      {/* 2. All-Layers Catalog (100% Algebraic Closure: includes recipes!) */}
      <section
        data-layer-catalog-section="true"
        className="flex min-h-0 flex-col gap-2.5 rounded-xl border border-border-subtle bg-surface-panel p-3"
      >
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
            <PackagePlus className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-catalog-heading')}</span>
          </div>
          <Badge variant="muted" className="font-mono">
            {catalogLayers.length}
          </Badge>
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-fg-muted"
            aria-hidden="true"
          />
          <Input
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder={formatFluentAttribute(l10n, 'lanes-catalog-search-input', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'lanes-catalog-search-input', 'aria-label')}
            className="h-8 pl-8 text-xs"
          />
        </div>

        <fieldset
          className="flex flex-wrap gap-1 border-0 p-0"
          aria-label={formatFluentMessage(l10n, 'lanes-catalog-heading')}
        >
          {CATALOG_FILTER_OPTIONS.map((opt) => {
            const active = catalogFilter === opt.key;
            return (
              <Button
                key={opt.key}
                variant={active ? 'default' : 'ghost'}
                size="sm"
                className="h-6 px-2 text-[11px]"
                aria-pressed={active}
                onClick={() => setCatalogFilter(opt.key)}
              >
                {formatFluentMessage(l10n, opt.labelId)}
              </Button>
            );
          })}
        </fieldset>

        {catalogLayers.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border-subtle bg-surface-canvas/50 p-3 text-center text-xs text-fg-muted">
            {formatFluentMessage(l10n, 'lanes-catalog-empty')}
          </p>
        ) : (
          <ul className="max-h-96 space-y-1.5 overflow-y-auto pr-0.5">
            {catalogLayers.map((layer) => {
              const inStack = entryLayerIds.includes(layer.id);
              const isEditingThis =
                focus.kind === 'layer' && !focus.isNew && focus.layerId === layer.id;
              const occupancy = computeLayerOccupancy(layer);
              const includeCount = layer.includes?.length ?? 0;
              const isDeletable = layer.archetype === 'tweak' || layer.archetype === 'recipe';

              return (
                <li
                  key={layer.id}
                  data-catalog-layer-id={layer.id}
                  className={cn(
                    'flex items-center justify-between gap-1.5 rounded-lg border px-2.5 py-2 text-xs transition-colors',
                    isEditingThis
                      ? 'border-accent-primary/60 bg-accent-primary/10'
                      : 'border-border-subtle bg-surface-canvas',
                  )}
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-medium text-fg-primary">{layer.title}</span>
                      {layer.archetype !== undefined && (
                        <Badge
                          variant={layer.archetype === 'recipe' ? 'accent' : 'muted'}
                          className="shrink-0 px-1.5 py-0 text-[10px]"
                        >
                          {formatFluentMessage(l10n, archetypeLabelId(layer.archetype))}
                        </Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-fg-muted">
                      <FourDotStrip occupancy={occupancy} />
                      {includeCount > 0 && (
                        <span className="font-mono text-[10px]">
                          {formatFluentMessage(l10n, 'lanes-recipes-deps-badge', {
                            count: includeCount,
                          })}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      data-catalog-edit-layer={layer.id}
                      aria-label={formatFluentAttribute(
                        l10n,
                        'lanes-catalog-edit-aria',
                        'aria-label',
                        { title: layer.title },
                      )}
                      title={formatFluentAttribute(l10n, 'lanes-catalog-edit-aria', 'title', {
                        title: layer.title,
                      })}
                      onClick={() => onSelectLayerForEdit(layer.id)}
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                    </Button>

                    {inStack ? (
                      <Badge variant="muted" className="shrink-0 gap-1 px-1.5 py-0.5 text-[10px]">
                        <Check className="h-3 w-3 text-status-success" aria-hidden="true" />
                        <span>{formatFluentMessage(l10n, 'lanes-catalog-in-stack')}</span>
                      </Badge>
                    ) : (
                      <Button
                        variant="secondary"
                        size="sm"
                        className="h-6 shrink-0 px-2 text-[11px]"
                        disabled={editingRecipe?.id === layer.id}
                        onClick={() => onPushLayer(layer.id)}
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" />
                        <span>{formatFluentMessage(l10n, 'lanes-catalog-add-btn')}</span>
                      </Button>
                    )}

                    {isDeletable && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6"
                        disabled={deletingLayerId === layer.id}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-recipes-delete-aria',
                          'aria-label',
                          { title: layer.title },
                        )}
                        onClick={() => {
                          void onDeleteLayer(layer);
                        }}
                      >
                        <Trash2 className="h-3 w-3 text-status-danger" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </aside>
  );
}
