import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import {
  draggable,
  dropTargetForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { useLocalization } from '@fluent/react';
import { assertNever, type LayerId } from '@virtualism/shared';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  CircleSlash,
  FilePlus2,
  GripVertical,
  Layers,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Button, cn } from '../../../shared/ui.ts';
import { archetypeLabelId } from '../model/archetypes.ts';
import type {
  FourDotOccupancy,
  GeometricOperator,
  StackTreeNode,
} from '../model/geometric-matrix.ts';
import {
  DRAFT_TWEAK_LAYER_ID,
  type EditingRecipeMeta,
  type StudioFocusMode,
} from '../model/layer-algebra-store.ts';

export type StackDropEdge = 'top' | 'bottom';

export interface StackWorkbenchPaneProps {
  readonly entryLayerIds: readonly LayerId[];
  readonly stackTree: readonly StackTreeNode[];
  readonly linearizedCount: number;
  readonly hasDraftChanges: boolean;
  readonly focus: StudioFocusMode;
  readonly editingRecipe?: EditingRecipeMeta;
  readonly isEditingRecipeDirty: boolean;
  readonly onSelectFolded: () => void;
  readonly onSelectLayerForEdit: (layerId: LayerId) => void;
  readonly onRemoveLayer: (layerId: LayerId) => void;
  readonly onMoveLayer: (layerId: LayerId, direction: 'up' | 'down') => void;
  readonly onReorderLayer: (sourceLayerId: LayerId, targetIndex: number) => void;
  readonly onClearStack: () => void;
  readonly onResetDraftTweaks: () => void;
  readonly onOpenLayerPicker: () => void;
  readonly onCreateNewLayer: () => void;
}

const STACK_LAYER_DRAG_KIND = 'virtualism-stack-layer' as const;

interface StackLayerDragData {
  readonly kind: typeof STACK_LAYER_DRAG_KIND;
  readonly layerId: LayerId;
}

function isStackLayerDragData(
  data: Readonly<Record<string | symbol, unknown>>,
): data is Readonly<Record<string | symbol, unknown>> & StackLayerDragData {
  return data['kind'] === STACK_LAYER_DRAG_KIND && typeof data['layerId'] === 'string';
}

function readDropEdge(data: Readonly<Record<string | symbol, unknown>>): StackDropEdge | null {
  const edge = data['edge'];
  return edge === 'top' || edge === 'bottom' ? edge : null;
}

/**
 * Translates a visual top-to-bottom drop (where index 0 on screen is the highest-precedence
 * top layer) into the target index in bottom-to-top `entryLayerIds`.
 */
export function computeStackDropTargetIndex(
  entryLayerIds: readonly LayerId[],
  sourceLayerId: LayerId,
  targetLayerId: LayerId,
  edge: StackDropEdge,
): number | null {
  const n = entryLayerIds.length;
  if (n <= 1 || sourceLayerId === targetLayerId) {
    return null;
  }
  const sourceEntryIdx = entryLayerIds.indexOf(sourceLayerId);
  const targetEntryIdx = entryLayerIds.indexOf(targetLayerId);
  if (sourceEntryIdx === -1 || targetEntryIdx === -1) {
    return null;
  }

  // Convert bottom-to-top entry indices into top-to-bottom visual indices.
  const visualSource = n - 1 - sourceEntryIdx;
  const visualTarget = n - 1 - targetEntryIdx;

  let nextVisualIdx: number;
  if (edge === 'top') {
    nextVisualIdx = visualSource < visualTarget ? visualTarget - 1 : visualTarget;
  } else {
    nextVisualIdx = visualSource < visualTarget ? visualTarget : visualTarget + 1;
  }

  const targetEntryIndex = n - 1 - nextVisualIdx;
  if (targetEntryIndex < 0 || targetEntryIndex >= n || targetEntryIndex === sourceEntryIdx) {
    return null;
  }
  return targetEntryIndex;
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
  readonly onReorderLayer: (sourceLayerId: LayerId, targetIndex: number) => void;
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
  onReorderLayer,
  onRemoveLayer,
}: StackTreeBranchProps) {
  const { l10n } = useLocalization();
  const rowRef = useRef<HTMLDivElement | null>(null);
  const dragHandleRef = useRef<HTMLButtonElement | null>(null);
  const entryLayerIdsRef = useRef<readonly LayerId[]>(entryLayerIds);
  const onReorderLayerRef = useRef(onReorderLayer);
  entryLayerIdsRef.current = entryLayerIds;
  onReorderLayerRef.current = onReorderLayer;

  const [isDragging, setIsDragging] = useState(false);
  const [dropEdge, setDropEdge] = useState<StackDropEdge | null>(null);

  const canDragReorder = node.isExplicit && node.depth === 0 && entryLayerIds.length > 1;
  const hasChildren = node.children.length > 0;
  const isCollapsed = collapsedKeys.has(node.treeKey);
  const isSelected = focus.kind === 'layer' && !focus.isNew && focus.layerId === node.layerId;
  const explicitIdx = node.isExplicit ? entryLayerIds.indexOf(node.layerId) : -1;
  const canMoveUp = node.isExplicit && explicitIdx < entryLayerIds.length - 1;
  const canMoveDown = node.isExplicit && explicitIdx > 0;
  const indentPadding = Math.min(node.depth, 4) * 14;

  useEffect(() => {
    if (!canDragReorder) {
      setIsDragging(false);
      setDropEdge(null);
      return undefined;
    }
    const element = rowRef.current;
    if (element === null) {
      return undefined;
    }
    const dragHandle = dragHandleRef.current ?? undefined;

    return combine(
      draggable({
        element,
        ...(dragHandle !== undefined ? { dragHandle } : {}),
        getInitialData: () => ({
          kind: STACK_LAYER_DRAG_KIND,
          layerId: node.layerId,
        }),
        onDragStart: () => {
          setIsDragging(true);
        },
        onDrop: () => {
          setIsDragging(false);
        },
      }),
      dropTargetForElements({
        element,
        canDrop: ({ source }) =>
          isStackLayerDragData(source.data) && source.data.layerId !== node.layerId,
        getData: ({ input, element: targetEl }) => {
          const rect = targetEl.getBoundingClientRect();
          const edge: StackDropEdge = input.clientY < rect.top + rect.height / 2 ? 'top' : 'bottom';
          return {
            kind: STACK_LAYER_DRAG_KIND,
            layerId: node.layerId,
            edge,
          };
        },
        onDragEnter: ({ self }) => {
          setDropEdge(readDropEdge(self.data));
        },
        onDrag: ({ self }) => {
          setDropEdge(readDropEdge(self.data));
        },
        onDragLeave: () => {
          setDropEdge(null);
        },
        onDrop: ({ source, self }) => {
          setDropEdge(null);
          if (!isStackLayerDragData(source.data)) {
            return;
          }
          const edge = readDropEdge(self.data) ?? 'bottom';
          const targetIdx = computeStackDropTargetIndex(
            entryLayerIdsRef.current,
            source.data.layerId,
            node.layerId,
            edge,
          );
          if (targetIdx !== null) {
            onReorderLayerRef.current(source.data.layerId, targetIdx);
          }
        },
      }),
    );
  }, [canDragReorder, node.layerId]);

  return (
    <li
      data-stack-layer-id={node.layerId}
      data-stack-layer-role={node.isExplicit ? 'explicit' : 'included'}
      data-stack-depth={node.depth}
      className="space-y-1"
    >
      <div
        ref={rowRef}
        data-stack-drop-edge={dropEdge ?? undefined}
        style={indentPadding > 0 ? { marginLeft: `${indentPadding}px` } : undefined}
        className={cn(
          'flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs transition-colors',
          isSelected
            ? 'border-accent-primary bg-accent-primary/15 text-fg-primary'
            : node.isExplicit
              ? 'border-border-subtle bg-surface-canvas text-fg-primary hover:border-border-strong'
              : 'border-border-subtle/70 border-l-2 border-l-border-strong bg-surface-canvas/55 text-fg-secondary hover:border-border-strong',
          isDragging && 'opacity-50',
          dropEdge === 'top' && 'border-t-2 border-t-accent-primary',
          dropEdge === 'bottom' && 'border-b-2 border-b-accent-primary',
        )}
      >
        {node.isExplicit && node.depth === 0 && (
          <button
            ref={dragHandleRef}
            type="button"
            data-stack-drag-handle={node.layerId}
            disabled={!canDragReorder}
            aria-label={formatFluentAttribute(l10n, 'lanes-stack-drag-handle', 'aria-label', {
              title: node.title,
            })}
            title={formatFluentAttribute(l10n, 'lanes-stack-drag-handle', 'title', {
              title: node.title,
            })}
            className={cn(
              'flex h-5 w-4 shrink-0 items-center justify-center rounded text-fg-muted transition-colors',
              canDragReorder
                ? 'cursor-grab hover:bg-surface-elevated hover:text-fg-primary active:cursor-grabbing'
                : 'cursor-default opacity-35',
            )}
          >
            <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}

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
          <span className="h-5 w-2 shrink-0" aria-hidden="true" />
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
              onReorderLayer={onReorderLayer}
              onRemoveLayer={onRemoveLayer}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export function StackWorkbenchPane({
  entryLayerIds,
  stackTree,
  linearizedCount,
  hasDraftChanges,
  focus,
  editingRecipe,
  isEditingRecipeDirty,
  onSelectFolded,
  onSelectLayerForEdit,
  onRemoveLayer,
  onMoveLayer,
  onReorderLayer,
  onClearStack,
  onResetDraftTweaks,
  onOpenLayerPicker,
  onCreateNewLayer,
}: StackWorkbenchPaneProps) {
  const { l10n } = useLocalization();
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

  const totalEffectiveCount = linearizedCount + (hasDraftChanges ? 1 : 0);

  return (
    <aside data-stack-workbench-pane="true" className="flex min-h-0 flex-col gap-3">
      {/* Focused Active Layer Stack Pane (Z Axis Only) */}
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

        {/* Top Pinned Selector: Merged Overview */}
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
                onReorderLayer={onReorderLayer}
                onRemoveLayer={onRemoveLayer}
              />
            ))}
          </ul>
        )}

        {/* On-Demand Layer Addition & Creation Controls */}
        <div className="flex flex-col gap-1.5 border-t border-border-subtle pt-2.5">
          <Button
            variant="secondary"
            size="sm"
            className="w-full justify-center"
            data-open-layer-picker="true"
            onClick={onOpenLayerPicker}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-stack-add-layer-btn')}</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="w-full justify-center"
            data-create-blank-layer="true"
            onClick={onCreateNewLayer}
          >
            <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-stack-new-blank-btn')}</span>
          </Button>
        </div>
      </section>
    </aside>
  );
}
