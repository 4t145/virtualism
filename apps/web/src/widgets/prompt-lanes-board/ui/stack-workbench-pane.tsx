import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import {
  draggable,
  dropTargetForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { useLocalization } from '@fluent/react';
import {
  assertNever,
  formatLayerMention,
  formatProjectMention,
  isProjectLocalLayer,
  type LayerId,
  type PromptLayerDef,
} from '@virtualism/shared';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  CircleSlash,
  FilePlus2,
  GripVertical,
  Layers,
  PackagePlus,
  Plus,
  Share2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Button, cn } from '../../../shared/ui.ts';
import { resolveLayerKind } from '../model/folder-tags.ts';
import {
  countDistinctDescendantLayers,
  type FourDotOccupancy,
  type GeometricOperator,
  type StackTreeNode,
} from '../model/geometric-matrix.ts';
import { hasOwnLayerPatches, type StudioStackFocus } from '../model/layer-algebra-store.ts';
import { AiReferenceButton } from './ai-reference-button.tsx';

export type StackDropEdge = 'top' | 'bottom';

export interface StackWorkbenchPaneProps {
  readonly draft: PromptLayerDef;
  readonly isProjectRoot: boolean;
  readonly selfOccupancy: FourDotOccupancy;
  readonly baseEntryIds: readonly LayerId[];
  readonly stackTree: readonly StackTreeNode[];
  readonly totalLayerCount: number;
  readonly focus: StudioStackFocus;
  readonly creatingLocalLayer?: boolean;
  readonly onSelectMergedOverview: () => void;
  readonly onSelectSelfLayer: () => void;
  readonly onSelectStackLayer: (layerId: LayerId) => void;
  readonly onRemoveBaseLayer: (layerId: LayerId) => void;
  readonly onMoveBaseLayer: (layerId: LayerId, direction: 'up' | 'down') => void;
  readonly onReorderBaseLayer: (sourceLayerId: LayerId, targetIndex: number) => void;
  readonly onClearBaseLayers: () => void;
  readonly onCreateProjectLocalLayer?: () => Promise<void>;
  readonly onSaveSelfAsModule?: () => void;
  readonly onSaveLocalLayerAsModule?: (layerId: LayerId) => void;
  readonly onReferenceInAiChat?: (mention: string) => void;
  readonly onOpenBasePicker: () => void;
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
 * layer right beneath the root entry) into the target index in bottom-to-top `baseEntryIds`.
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
  readonly rootProjectId: LayerId;
  readonly baseEntryIds: readonly LayerId[];
  readonly focus: StudioStackFocus;
  readonly expandedRecipeKeys: ReadonlySet<string>;
  readonly collapsedLayerKeys: ReadonlySet<string>;
  readonly onToggleCollapse: (treeKey: string, isRecipeBlackbox: boolean) => void;
  readonly onSelectStackLayer: (layerId: LayerId) => void;
  readonly onMoveBaseLayer: (layerId: LayerId, direction: 'up' | 'down') => void;
  readonly onReorderBaseLayer: (sourceLayerId: LayerId, targetIndex: number) => void;
  readonly onRemoveBaseLayer: (layerId: LayerId) => void;
  readonly onSaveLocalLayerAsModule?: (layerId: LayerId) => void;
  readonly onReferenceInAiChat?: (mention: string) => void;
}

function StackTreeBranch({
  node,
  rootProjectId,
  baseEntryIds,
  focus,
  expandedRecipeKeys,
  collapsedLayerKeys,
  onToggleCollapse,
  onSelectStackLayer,
  onMoveBaseLayer,
  onReorderBaseLayer,
  onRemoveBaseLayer,
  onSaveLocalLayerAsModule,
  onReferenceInAiChat,
}: StackTreeBranchProps) {
  const { l10n } = useLocalization();
  const rowRef = useRef<HTMLDivElement | null>(null);
  const dragHandleRef = useRef<HTMLButtonElement | null>(null);
  const baseEntryIdsRef = useRef<readonly LayerId[]>(baseEntryIds);
  const onReorderBaseLayerRef = useRef(onReorderBaseLayer);
  baseEntryIdsRef.current = baseEntryIds;
  onReorderBaseLayerRef.current = onReorderBaseLayer;

  const [isDragging, setIsDragging] = useState(false);
  const [dropEdge, setDropEdge] = useState<StackDropEdge | null>(null);

  const canDragReorder = node.isExplicit && node.depth === 0 && baseEntryIds.length > 1;
  const hasChildren = node.children.length > 0;
  const isOwnedLocal = node.layer !== undefined && isProjectLocalLayer(node.layer, rootProjectId);
  const nodeKind = node.layer !== undefined ? resolveLayerKind(node.layer) : undefined;
  const isRecipeBlackbox = !isOwnedLocal && nodeKind === 'vrecipe' && hasChildren;
  const enclosedCount = isRecipeBlackbox ? countDistinctDescendantLayers(node) : 0;
  const isCollapsed = isRecipeBlackbox
    ? !expandedRecipeKeys.has(node.treeKey)
    : collapsedLayerKeys.has(node.treeKey);

  const isSelected = isOwnedLocal
    ? focus.kind === 'local-layer' && focus.layerId === node.layerId
    : focus.kind === 'base' && focus.layerId === node.layerId;

  const nodeDisplayTitle =
    node.title.trim().length > 0
      ? node.title
      : formatFluentMessage(l10n, 'lanes-studio-untitled-layer');

  const explicitIdx = node.isExplicit ? baseEntryIds.indexOf(node.layerId) : -1;
  const canMoveUp = node.isExplicit && explicitIdx < baseEntryIds.length - 1;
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
            baseEntryIdsRef.current,
            source.data.layerId,
            node.layerId,
            edge,
          );
          if (targetIdx !== null) {
            onReorderBaseLayerRef.current(source.data.layerId, targetIdx);
          }
        },
      }),
    );
  }, [canDragReorder, node.layerId]);

  return (
    <li
      data-stack-layer-id={node.layerId}
      data-stack-layer-role={node.isExplicit ? 'explicit' : 'included'}
      data-stack-layer-ownership={isOwnedLocal ? 'local' : 'external'}
      data-stack-depth={node.depth}
      className="space-y-1"
    >
      <div
        ref={rowRef}
        data-stack-drop-edge={dropEdge ?? undefined}
        style={indentPadding > 0 ? { marginLeft: `${indentPadding}px` } : undefined}
        className={cn(
          'flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs transition-colors',
          isSelected && isOwnedLocal
            ? 'border-accent-primary bg-accent-primary/15 text-fg-primary'
            : isSelected
              ? 'border-status-warning bg-status-warning/15 text-fg-primary'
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
              title: nodeDisplayTitle,
            })}
            title={formatFluentAttribute(l10n, 'lanes-stack-drag-handle', 'title', {
              title: nodeDisplayTitle,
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
              title: nodeDisplayTitle,
            })}
            onClick={() => onToggleCollapse(node.treeKey, isRecipeBlackbox)}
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
          onClick={() => onSelectStackLayer(node.layerId)}
          className="flex min-w-0 flex-1 flex-col gap-0.5 text-left cursor-pointer"
        >
          <div className="flex items-center gap-1.5">
            {node.loadOrder !== null && (
              <Badge variant="muted" className="shrink-0 px-1 py-0 font-mono text-[10px]">
                #{node.loadOrder}
              </Badge>
            )}
            <span className="truncate font-medium">{nodeDisplayTitle}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <FourDotStrip occupancy={node.occupancy} />
            {isOwnedLocal ? (
              <Badge
                variant="accent"
                data-stack-local-badge={node.layerId}
                className="px-1.5 py-0 text-[10px]"
              >
                {formatFluentMessage(l10n, 'lanes-stack-local-badge')}
              </Badge>
            ) : isRecipeBlackbox ? (
              <Badge
                variant="accent"
                data-vrecipe-blackbox-badge={node.layerId}
                className="px-1.5 py-0 text-[10px]"
              >
                {formatFluentMessage(l10n, 'lanes-stack-vrecipe-blackbox-badge', {
                  count: enclosedCount,
                })}
              </Badge>
            ) : (
              <Badge
                variant="muted"
                data-stack-external-badge={node.layerId}
                className="px-1.5 py-0 text-[10px]"
              >
                {formatFluentMessage(
                  l10n,
                  nodeKind === 'vrecipe'
                    ? 'lanes-studio-badge-vrecipe'
                    : 'lanes-stack-external-badge',
                )}
              </Badge>
            )}
            {node.isCyclicRef && (
              <Badge variant="danger" className="px-1 py-0 text-[10px]">
                {formatFluentMessage(l10n, 'lanes-tree-cycle-badge')}
              </Badge>
            )}
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
          {onReferenceInAiChat !== undefined && (
            <AiReferenceButton
              mention={formatLayerMention(node.layerId)}
              onReference={onReferenceInAiChat}
            />
          )}
          {node.isExplicit && (
            <>
              {isOwnedLocal && onSaveLocalLayerAsModule !== undefined && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  data-stack-save-local-module={node.layerId}
                  aria-label={formatFluentAttribute(
                    l10n,
                    'lanes-stack-save-local-module-aria',
                    'aria-label',
                    { title: nodeDisplayTitle },
                  )}
                  title={formatFluentAttribute(
                    l10n,
                    'lanes-stack-save-local-module-aria',
                    'title',
                    {
                      title: nodeDisplayTitle,
                    },
                  )}
                  onClick={(event) => {
                    event.stopPropagation();
                    onSaveLocalLayerAsModule(node.layerId);
                  }}
                >
                  <Share2 className="h-3 w-3 text-accent-primary" aria-hidden="true" />
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                disabled={!canMoveUp}
                aria-label={formatFluentAttribute(l10n, 'lanes-stack-move-higher', 'aria-label')}
                title={formatFluentAttribute(l10n, 'lanes-stack-move-higher', 'title')}
                onClick={() => onMoveBaseLayer(node.layerId, 'up')}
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
                onClick={() => onMoveBaseLayer(node.layerId, 'down')}
              >
                <ArrowDown className="h-3 w-3" aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                aria-label={formatFluentAttribute(l10n, 'lanes-stack-remove-layer', 'aria-label')}
                onClick={() => onRemoveBaseLayer(node.layerId)}
              >
                <X className="h-3 w-3 text-status-danger" aria-hidden="true" />
              </Button>
            </>
          )}
        </div>
      </div>

      {hasChildren && !isCollapsed && (
        <ul className="space-y-1">
          {node.children.map((child) => (
            <StackTreeBranch
              key={child.treeKey}
              node={child}
              rootProjectId={rootProjectId}
              baseEntryIds={baseEntryIds}
              focus={focus}
              expandedRecipeKeys={expandedRecipeKeys}
              collapsedLayerKeys={collapsedLayerKeys}
              onToggleCollapse={onToggleCollapse}
              onSelectStackLayer={onSelectStackLayer}
              onMoveBaseLayer={onMoveBaseLayer}
              onReorderBaseLayer={onReorderBaseLayer}
              onRemoveBaseLayer={onRemoveBaseLayer}
              {...(onSaveLocalLayerAsModule !== undefined ? { onSaveLocalLayerAsModule } : {})}
              {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export function StackWorkbenchPane({
  draft,
  isProjectRoot,
  selfOccupancy,
  baseEntryIds,
  stackTree,
  totalLayerCount,
  focus,
  creatingLocalLayer = false,
  onSelectMergedOverview,
  onSelectSelfLayer,
  onSelectStackLayer,
  onRemoveBaseLayer,
  onMoveBaseLayer,
  onReorderBaseLayer,
  onClearBaseLayers,
  onCreateProjectLocalLayer,
  onSaveSelfAsModule,
  onSaveLocalLayerAsModule,
  onReferenceInAiChat,
  onOpenBasePicker,
}: StackWorkbenchPaneProps) {
  const { l10n } = useLocalization();
  // External `vrecipe` nodes with children default to COLLAPSED (black-box package UX) until expanded;
  // regular `vlayer` nodes default to EXPANDED until collapsed.
  const [expandedRecipeKeys, setExpandedRecipeKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [collapsedLayerKeys, setCollapsedLayerKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const handleToggleCollapse = (treeKey: string, isRecipeBlackbox: boolean): void => {
    if (isRecipeBlackbox) {
      setExpandedRecipeKeys((prev) => {
        const next = new Set(prev);
        if (next.has(treeKey)) {
          next.delete(treeKey);
        } else {
          next.add(treeKey);
        }
        return next;
      });
      return;
    }
    setCollapsedLayerKeys((prev) => {
      const next = new Set(prev);
      if (next.has(treeKey)) {
        next.delete(treeKey);
      } else {
        next.add(treeKey);
      }
      return next;
    });
  };

  const selfDisplayTitle =
    draft.title.trim().length > 0
      ? draft.title.trim()
      : formatFluentMessage(l10n, 'lanes-studio-untitled-layer');
  const hasBaseLayers = baseEntryIds.length > 0;
  const canSaveSelf =
    isProjectRoot && hasOwnLayerPatches(draft) && onSaveSelfAsModule !== undefined;

  return (
    <aside
      data-stack-workbench-pane="true"
      className="flex min-h-0 w-60 shrink-0 flex-col border-r border-border-subtle bg-surface-canvas/50"
    >
      <section
        data-active-stack-section="true"
        className="flex min-h-0 flex-1 flex-col gap-2.5 p-2.5"
      >
        {/* Header: Project/Module Layer Stack + Total Count (always >= 1) */}
        <div className="flex shrink-0 items-center justify-between gap-2 text-xs">
          <div className="flex min-w-0 items-center gap-1.5 font-semibold text-fg-primary">
            <Layers className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
            <span className="truncate">
              {formatFluentMessage(
                l10n,
                isProjectRoot ? 'lanes-stack-project-heading' : 'lanes-stack-module-heading',
              )}
            </span>
          </div>
          <Badge
            variant="muted"
            className="shrink-0 font-mono text-[10px]"
            data-stack-total-layers={totalLayerCount}
          >
            {formatFluentMessage(l10n, 'lanes-studio-telemetry-layers', {
              count: totalLayerCount,
            })}
          </Badge>
        </div>

        {/* Row 1: Merged Overview (Final Effective Result) */}
        <button
          type="button"
          data-select-merged-overview="true"
          aria-pressed={focus.kind === 'merged'}
          onClick={onSelectMergedOverview}
          className={cn(
            'flex w-full shrink-0 items-center justify-between gap-2 rounded-lg border px-2 py-1.5 text-left text-xs transition-colors cursor-pointer',
            focus.kind === 'merged'
              ? 'border-accent-primary bg-accent-primary/15 text-fg-primary'
              : 'border-border-subtle bg-surface-panel text-fg-secondary hover:border-border-strong hover:text-fg-primary',
          )}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-accent-primary/20 text-accent-primary">
              <Layers className="h-3 w-3" aria-hidden="true" />
            </span>
            <span className="truncate font-semibold">
              {formatFluentMessage(l10n, 'lanes-stack-merged-selector')}
            </span>
          </div>
          <Badge variant="muted" className="shrink-0 font-mono text-[10px]">
            {totalLayerCount}
          </Badge>
        </button>

        {/* Pinned Top Row: ★ Project Root Entry / ★ Self Layer */}
        <div className="shrink-0 border-t border-border-subtle pt-2">
          <div
            className={cn(
              'flex w-full items-center gap-1 rounded-lg border px-2 py-1.5 text-xs transition-colors',
              focus.kind === 'self'
                ? 'border-accent-primary bg-accent-primary/15 text-fg-primary shadow-xs'
                : 'border-accent-primary/35 bg-accent-primary/5 text-fg-primary hover:border-accent-primary/70',
            )}
          >
            <button
              type="button"
              data-select-self-layer="true"
              aria-current={focus.kind === 'self' ? 'true' : undefined}
              onClick={onSelectSelfLayer}
              className="flex min-w-0 flex-1 flex-col gap-1 text-left cursor-pointer"
            >
              <div className="flex w-full items-center justify-between gap-1.5">
                <span className="truncate font-semibold">
                  {formatFluentMessage(
                    l10n,
                    isProjectRoot ? 'lanes-stack-project-root-title' : 'lanes-studio-doc-title',
                    { title: selfDisplayTitle },
                  )}
                </span>
                <Badge variant="accent" className="shrink-0 px-1 py-0 text-[10px]">
                  {formatFluentMessage(
                    l10n,
                    isProjectRoot ? 'lanes-stack-project-entry-badge' : 'lanes-stack-self-badge',
                  )}
                </Badge>
              </div>
              <div className="flex w-full items-center justify-between gap-1.5">
                <span className="truncate text-[10px] text-fg-muted">
                  {formatFluentMessage(
                    l10n,
                    hasBaseLayers
                      ? 'lanes-stack-self-subtitle-with-base'
                      : 'lanes-stack-self-subtitle-standalone',
                  )}
                </span>
                <FourDotStrip occupancy={selfOccupancy} />
              </div>
            </button>
            <div className="flex shrink-0 items-center gap-0.5">
              {onReferenceInAiChat !== undefined && (
                <AiReferenceButton
                  mention={
                    isProjectRoot ? formatProjectMention(draft.id) : formatLayerMention(draft.id)
                  }
                  onReference={onReferenceInAiChat}
                  className="hover:bg-surface-canvas"
                />
              )}
              {canSaveSelf && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 shrink-0 text-accent-primary hover:bg-surface-canvas"
                  data-stack-save-self-module="true"
                  aria-label={formatFluentAttribute(
                    l10n,
                    'lanes-stack-save-self-module-aria',
                    'aria-label',
                  )}
                  title={formatFluentAttribute(l10n, 'lanes-stack-save-self-module-aria', 'title')}
                  onClick={(event) => {
                    event.stopPropagation();
                    onSaveSelfAsModule();
                  }}
                >
                  <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Underneath Layer Stack (`includes`, scrollable region with top action bar) */}
        <div className="flex min-h-0 flex-1 flex-col gap-2 border-t border-border-subtle pt-2">
          <div className="flex shrink-0 items-center justify-between gap-2 text-[11px]">
            <span className="font-medium text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-stack-base-heading')}
            </span>
            {hasBaseLayers && (
              <Button
                variant="ghost"
                size="sm"
                className="h-5 shrink-0 px-1.5 text-[10px] text-fg-muted hover:text-fg-primary"
                data-clear-base-layers="true"
                onClick={onClearBaseLayers}
              >
                <CircleSlash className="h-3 w-3" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-stack-clear-base-btn')}</span>
              </Button>
            )}
          </div>

          <div
            data-stack-top-actions="true"
            className={cn(
              'shrink-0',
              isProjectRoot && onCreateProjectLocalLayer !== undefined
                ? 'grid grid-cols-2 gap-1.5'
                : 'flex flex-col',
            )}
          >
            {isProjectRoot && onCreateProjectLocalLayer !== undefined && (
              <Button
                variant="secondary"
                size="sm"
                className="h-7 w-full justify-center gap-1 px-2 text-[11px]"
                data-create-project-layer="true"
                disabled={creatingLocalLayer}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-stack-create-local-btn',
                  'aria-label',
                )}
                title={formatFluentAttribute(l10n, 'lanes-stack-create-local-btn', 'title')}
                onClick={() => {
                  void onCreateProjectLocalLayer();
                }}
              >
                <FilePlus2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {formatFluentMessage(l10n, 'lanes-stack-create-local-btn')}
                </span>
              </Button>
            )}
            <Button
              variant={isProjectRoot ? 'outline' : 'secondary'}
              size="sm"
              className="h-7 w-full justify-center gap-1 px-2 text-[11px]"
              data-open-base-picker="true"
              aria-label={formatFluentAttribute(l10n, 'lanes-stack-add-base-btn', 'aria-label')}
              title={formatFluentAttribute(l10n, 'lanes-stack-add-base-btn', 'title')}
              onClick={onOpenBasePicker}
            >
              <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {formatFluentMessage(l10n, 'lanes-stack-add-base-btn')}
              </span>
            </Button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
            {!hasBaseLayers ? (
              <div
                data-base-stack-empty="true"
                className="rounded-lg border border-dashed border-border-subtle bg-surface-panel/60 p-2.5 text-[11px] leading-relaxed text-fg-muted"
              >
                {formatFluentMessage(l10n, 'lanes-stack-base-empty-hint')}
              </div>
            ) : (
              <ul className="space-y-1.5" data-layer-stack-list="true">
                {stackTree.map((node) => (
                  <StackTreeBranch
                    key={node.treeKey}
                    node={node}
                    rootProjectId={draft.id}
                    baseEntryIds={baseEntryIds}
                    focus={focus}
                    expandedRecipeKeys={expandedRecipeKeys}
                    collapsedLayerKeys={collapsedLayerKeys}
                    onToggleCollapse={handleToggleCollapse}
                    onSelectStackLayer={onSelectStackLayer}
                    onMoveBaseLayer={onMoveBaseLayer}
                    onReorderBaseLayer={onReorderBaseLayer}
                    onRemoveBaseLayer={onRemoveBaseLayer}
                    {...(onSaveLocalLayerAsModule !== undefined
                      ? { onSaveLocalLayerAsModule }
                      : {})}
                    {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
                  />
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>
    </aside>
  );
}
