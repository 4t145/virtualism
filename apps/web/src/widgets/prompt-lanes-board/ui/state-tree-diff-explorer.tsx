import { useLocalization } from '@fluent/react';
import {
  assertNever,
  formatStateFieldMention,
  type JsonValue,
  type LayerId,
  type StateFieldSchema,
} from '@virtualism/shared';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  GitCompare,
  Lock,
  Minus,
  Plus,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Button, cn } from '../../../shared/ui.ts';
import {
  resolveLayerDisplayTitle,
  type TreeDiffCounts,
  type TreeDiffNode,
  type TreeDiffResult,
  type TreeDiffStatus,
} from '../model/tree-diff.ts';
import { AiReferenceButton } from './ai-reference-button.tsx';

export interface StateTreeDiffExplorerProps {
  readonly diff: TreeDiffResult;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly scope?: string;
  readonly defaultFilter?: 'all' | 'changes';
  readonly compact?: boolean;
  readonly onReferenceStateField?: (mention: string) => void;
}

const MAX_INLINE_JSON_CHARS = 180;

function formatCompactJsonValue(value: JsonValue): string {
  if (typeof value === 'string') {
    const serialized = JSON.stringify(value);
    return serialized.length > MAX_INLINE_JSON_CHARS
      ? `${serialized.slice(0, MAX_INLINE_JSON_CHARS - 1)}…"`
      : serialized;
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return String(value);
  }
  const serialized = JSON.stringify(value);
  return serialized.length > MAX_INLINE_JSON_CHARS
    ? `${serialized.slice(0, MAX_INLINE_JSON_CHARS - 1)}…`
    : serialized;
}

function formatSchemaRange(schema: StateFieldSchema): string | undefined {
  if (schema.kind !== 'integer' && schema.kind !== 'number') {
    return undefined;
  }
  const hasMin = schema.min !== undefined;
  const hasMax = schema.max !== undefined || schema.maxRef !== undefined;
  if (!hasMin && !hasMax) {
    return undefined;
  }
  const minPart = schema.min !== undefined ? String(schema.min) : '−∞';
  const maxPart =
    schema.maxRef !== undefined
      ? schema.maxRef
      : schema.max !== undefined
        ? String(schema.max)
        : '+∞';
  return `${minPart}..${maxPart}`;
}

function collectDefaultExpandedPaths(
  nodes: readonly TreeDiffNode[],
  hasGlobalChanges: boolean,
  out: Set<string>,
): void {
  for (const node of nodes) {
    if (node.children.length === 0) {
      continue;
    }
    const shouldExpand =
      node.status === 'modified-branch' ||
      node.status === 'added' ||
      node.status === 'removed' ||
      node.status === 'replaced' ||
      (!hasGlobalChanges && node.segments.length === 1);
    if (shouldExpand) {
      out.add(node.path);
    }
    collectDefaultExpandedPaths(node.children, hasGlobalChanges, out);
  }
}

function collectAllBranchPaths(nodes: readonly TreeDiffNode[], out: Set<string>): void {
  for (const node of nodes) {
    if (node.children.length > 0) {
      out.add(node.path);
      collectAllBranchPaths(node.children, out);
    }
  }
}

function filterChangedNodes(nodes: readonly TreeDiffNode[]): readonly TreeDiffNode[] {
  const result: TreeDiffNode[] = [];
  for (const node of nodes) {
    if (node.status === 'unchanged') {
      continue;
    }
    if (node.status === 'modified-branch') {
      const filteredChildren = filterChangedNodes(node.children);
      if (filteredChildren.length > 0) {
        result.push({
          ...node,
          children: filteredChildren,
        });
      }
      continue;
    }
    result.push(node);
  }
  return result;
}

function statusContainerClass(status: TreeDiffStatus): string {
  switch (status) {
    case 'added':
      return 'border-status-success/40 bg-status-success/10';
    case 'replaced':
      return 'border-status-warning/40 bg-status-warning/10';
    case 'removed':
      return 'border-status-danger/45 bg-status-danger/10';
    case 'modified-branch':
      return 'border-accent-primary/35 bg-surface-canvas';
    case 'unchanged':
      return 'border-border-subtle bg-surface-canvas/60';
    default:
      return assertNever(status);
  }
}

function BranchCountsBadges({ counts }: Readonly<{ counts: TreeDiffCounts }>) {
  const { l10n } = useLocalization();
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {counts.added > 0 && (
        <Badge variant="success" className="px-1.5 py-0 font-mono text-[10px]">
          {formatFluentMessage(l10n, 'lanes-diff-branch-added', { count: counts.added })}
        </Badge>
      )}
      {counts.replaced > 0 && (
        <Badge variant="warning" className="px-1.5 py-0 font-mono text-[10px]">
          {formatFluentMessage(l10n, 'lanes-diff-branch-replaced', { count: counts.replaced })}
        </Badge>
      )}
      {counts.removed > 0 && (
        <Badge variant="danger" className="px-1.5 py-0 font-mono text-[10px]">
          {formatFluentMessage(l10n, 'lanes-diff-branch-removed', { count: counts.removed })}
        </Badge>
      )}
    </span>
  );
}

interface TreeDiffNodeRowProps {
  readonly node: TreeDiffNode;
  readonly depth: number;
  readonly expandedPaths: ReadonlySet<string>;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly onTogglePath: (path: string) => void;
  readonly onReferenceStateField?: (mention: string) => void;
}

function TreeDiffNodeRow({
  node,
  depth,
  expandedPaths,
  layerTitles,
  onTogglePath,
  onReferenceStateField,
}: TreeDiffNodeRowProps) {
  const { l10n } = useLocalization();
  const hasChildren = node.children.length > 0;
  const isExpanded = expandedPaths.has(node.path);

  const originTitle = resolveLayerDisplayTitle(
    node.originLayerId,
    layerTitles,
    node.originLayerTitle,
  );
  const winningTitle = resolveLayerDisplayTitle(
    node.winningLayerId,
    layerTitles,
    node.winningLayerTitle,
  );
  const prevTitle =
    node.previousLayerId !== undefined
      ? resolveLayerDisplayTitle(node.previousLayerId, layerTitles, node.previousLayerTitle)
      : originTitle;
  const removerTitle =
    node.removedByLayerId !== undefined
      ? resolveLayerDisplayTitle(node.removedByLayerId, layerTitles, node.removedByLayerTitle)
      : winningTitle;

  const schemaRange =
    node.fieldSchema !== undefined ? formatSchemaRange(node.fieldSchema) : undefined;
  const schemaDesc =
    node.fieldSchema !== undefined && node.fieldSchema.kind !== 'object'
      ? node.fieldSchema.description
      : undefined;

  const isTopLevel = depth === 0;
  const showInlineScalarCurrent =
    !hasChildren &&
    node.currentValue !== undefined &&
    (node.status === 'unchanged' || node.status === 'added');

  return (
    <li data-tree-diff-node={node.path} data-tree-diff-status={node.status} className="space-y-1">
      <div
        className={cn(
          'rounded-lg border px-2.5 py-1.5 text-xs transition-colors',
          statusContainerClass(node.status),
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          {/* Left: Expand chevron + key name + schema pills */}
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {hasChildren ? (
              <button
                type="button"
                data-tree-diff-toggle={node.path}
                aria-expanded={isExpanded}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-diff-toggle-node-aria',
                  'aria-label',
                  {
                    path: node.path,
                  },
                )}
                onClick={() => onTogglePath(node.path)}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-fg-muted hover:bg-surface-elevated hover:text-fg-primary cursor-pointer"
              >
                {isExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            ) : (
              <span className="inline-flex h-5 w-4 shrink-0 items-center justify-center font-mono text-[11px]">
                {node.status === 'added' ? (
                  <Plus className="h-3 w-3 text-status-success" aria-hidden="true" />
                ) : node.status === 'removed' ? (
                  <Minus className="h-3 w-3 text-status-danger" aria-hidden="true" />
                ) : node.status === 'replaced' ? (
                  <span className="font-bold text-status-warning">~</span>
                ) : (
                  <span className="text-fg-muted/50">·</span>
                )}
              </span>
            )}

            <span
              className={cn(
                'font-mono font-semibold',
                node.status === 'removed' ? 'text-status-danger line-through' : 'text-fg-primary',
              )}
            >
              {node.key}
            </span>

            {node.fieldSchema !== undefined && (
              <Badge variant="muted" className="px-1.5 py-0 font-mono text-[10px]">
                {node.fieldSchema.kind}
              </Badge>
            )}

            {schemaRange !== undefined && (
              <Badge variant="muted" className="px-1.5 py-0 font-mono text-[10px]">
                {schemaRange}
              </Badge>
            )}

            {node.isSecret ? (
              <Badge variant="warning" className="gap-0.5 px-1.5 py-0 text-[10px]">
                <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-state-visibility-secret')}</span>
              </Badge>
            ) : (
              isTopLevel &&
              node.fieldSchema !== undefined && (
                <Badge variant="muted" className="px-1.5 py-0 text-[10px]">
                  {formatFluentMessage(l10n, 'lanes-state-visibility-public')}
                </Badge>
              )
            )}

            {hasChildren && !isExpanded && (
              <span className="font-mono text-[10px] text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-diff-object-summary', {
                  count: node.children.length,
                })}
              </span>
            )}
          </div>

          {/* Right: Status & Layer Attribution */}
          <div className="flex flex-wrap items-center gap-1.5">
            {node.status === 'modified-branch' && <BranchCountsBadges counts={node.counts} />}

            {node.status === 'added' && (
              <>
                <Badge variant="success" className="px-1.5 py-0 text-[10px]">
                  {formatFluentMessage(l10n, 'lanes-diff-status-added')}
                </Badge>
                <Badge variant="muted" className="text-[10px]">
                  {winningTitle}
                </Badge>
              </>
            )}

            {node.status === 'replaced' && (
              <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                {formatFluentMessage(l10n, 'lanes-diff-status-replaced')}
              </Badge>
            )}

            {node.status === 'removed' && (
              <>
                <Badge variant="danger" className="px-1.5 py-0 text-[10px]">
                  {formatFluentMessage(l10n, 'lanes-diff-status-removed')}
                </Badge>
                <span className="text-[11px] text-status-danger">
                  {node.previousLayerId !== undefined
                    ? formatFluentMessage(l10n, 'lanes-diff-removed-by', {
                        remover: removerTitle,
                        origin: prevTitle,
                      })
                    : formatFluentMessage(l10n, 'lanes-diff-removed-by-only', {
                        remover: removerTitle,
                      })}
                </span>
              </>
            )}

            {node.status === 'unchanged' && (
              <Badge variant="muted" className="text-[10px]">
                {originTitle}
              </Badge>
            )}

            {onReferenceStateField !== undefined && node.status !== 'removed' && (
              <AiReferenceButton
                mention={formatStateFieldMention(
                  node.path,
                  node.winningLayerId ?? node.originLayerId,
                )}
                onReference={onReferenceStateField}
              />
            )}
          </div>
        </div>

        {/* Optional Field Schema Description */}
        {schemaDesc !== undefined && (
          <p className="mt-0.5 pl-6 text-[11px] text-fg-muted">{schemaDesc}</p>
        )}

        {/* Inline Value / Git Diff Rendering */}
        {node.status === 'replaced' && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-6">
            {node.previousValue !== undefined && (
              <span
                data-tree-diff-old={node.path}
                className="inline-flex max-w-full flex-wrap items-center gap-1 rounded border border-status-danger/35 bg-status-danger/10 px-2 py-0.5 font-mono text-[11px] text-status-danger line-through"
              >
                <span>-</span>
                <span className="break-all">{formatCompactJsonValue(node.previousValue)}</span>
                <span className="font-sans text-[10px] no-underline opacity-85">({prevTitle})</span>
              </span>
            )}
            <span className="text-fg-muted" aria-hidden="true">
              →
            </span>
            {node.currentValue !== undefined && (
              <span
                data-tree-diff-new={node.path}
                className="inline-flex max-w-full flex-wrap items-center gap-1 rounded border border-status-success/40 bg-status-success/10 px-2 py-0.5 font-mono text-[11px] text-status-success"
              >
                <span>+</span>
                <span className="break-all">{formatCompactJsonValue(node.currentValue)}</span>
                <span className="font-sans text-[10px] opacity-85">({winningTitle})</span>
              </span>
            )}
          </div>
        )}

        {node.status === 'removed' && !hasChildren && node.previousValue !== undefined && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-6">
            <span
              data-tree-diff-old={node.path}
              className="inline-flex max-w-full flex-wrap items-center gap-1 rounded border border-status-danger/35 bg-status-danger/10 px-2 py-0.5 font-mono text-[11px] text-status-danger line-through"
            >
              <span>-</span>
              <span className="break-all">{formatCompactJsonValue(node.previousValue)}</span>
            </span>
          </div>
        )}

        {showInlineScalarCurrent && node.currentValue !== undefined && (
          <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-6">
            <span
              data-tree-diff-value={node.path}
              className={cn(
                'inline-flex max-w-full items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] break-all',
                node.status === 'added'
                  ? 'border-status-success/40 bg-status-success/10 text-status-success'
                  : 'border-border-subtle bg-surface-panel text-fg-secondary',
              )}
            >
              {node.status === 'added' && <span>+</span>}
              <span>{formatCompactJsonValue(node.currentValue)}</span>
            </span>
          </div>
        )}

        {!hasChildren &&
          node.currentValue === undefined &&
          node.previousValue === undefined &&
          node.fieldSchema !== undefined && (
            <div className="mt-1 pl-6 text-[11px] italic text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-diff-schema-only')}
            </div>
          )}
      </div>

      {/* Recursive Children */}
      {hasChildren && isExpanded && (
        <ul className="ml-4 space-y-1 border-l border-border-subtle/80 pl-2.5">
          {node.children.map((child) => (
            <TreeDiffNodeRow
              key={child.path}
              node={child}
              depth={depth + 1}
              expandedPaths={expandedPaths}
              {...(layerTitles !== undefined ? { layerTitles } : {})}
              onTogglePath={onTogglePath}
              {...(onReferenceStateField !== undefined ? { onReferenceStateField } : {})}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export function StateTreeDiffExplorer({
  diff,
  layerTitles,
  scope = 'state',
  defaultFilter = 'all',
  compact = false,
  onReferenceStateField,
}: StateTreeDiffExplorerProps) {
  const { l10n } = useLocalization();
  const [filterMode, setFilterMode] = useState<'all' | 'changes'>(defaultFilter);

  const defaultExpanded = useMemo(() => {
    const set = new Set<string>();
    collectDefaultExpandedPaths(diff.roots, diff.counts.totalChanges > 0, set);
    return set;
  }, [diff]);

  const [manualOverrides, setManualOverrides] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(),
  );

  const expandedPaths = useMemo(() => {
    const merged = new Set<string>(defaultExpanded);
    for (const [path, open] of manualOverrides.entries()) {
      if (open) {
        merged.add(path);
      } else {
        merged.delete(path);
      }
    }
    return merged;
  }, [defaultExpanded, manualOverrides]);

  const visibleRoots = useMemo(
    () => (filterMode === 'changes' ? filterChangedNodes(diff.roots) : diff.roots),
    [diff.roots, filterMode],
  );

  const hasAnyBranch = useMemo(
    () => diff.roots.some((node) => node.children.length > 0),
    [diff.roots],
  );

  const handleTogglePath = (path: string): void => {
    setManualOverrides((prev) => {
      const next = new Map(prev);
      const currentlyOpen = expandedPaths.has(path);
      next.set(path, !currentlyOpen);
      return next;
    });
  };

  const handleExpandAll = (): void => {
    const all = new Set<string>();
    collectAllBranchPaths(diff.roots, all);
    const next = new Map<string, boolean>();
    for (const p of all) {
      next.set(p, true);
    }
    setManualOverrides(next);
  };

  const handleCollapseAll = (): void => {
    const all = new Set<string>();
    collectAllBranchPaths(diff.roots, all);
    const next = new Map<string, boolean>();
    for (const p of all) {
      next.set(p, false);
    }
    setManualOverrides(next);
  };

  if (diff.roots.length === 0) {
    return (
      <p
        data-tree-diff-explorer={scope}
        className="rounded-lg border border-dashed border-border-subtle bg-surface-canvas/50 p-3 text-center text-xs text-fg-muted"
      >
        {formatFluentMessage(l10n, 'lanes-diff-empty-tree')}
      </p>
    );
  }

  return (
    <div
      data-tree-diff-explorer={scope}
      className={cn('space-y-2', compact ? 'text-[11px]' : 'text-xs')}
    >
      {/* Diff Toolbar: Summary Counters + All/Changes Filter + Expand/Collapse */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-canvas px-2.5 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <GitCompare className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
          {diff.counts.totalChanges > 0 ? (
            <BranchCountsBadges counts={diff.counts} />
          ) : (
            <span className="text-[11px] text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-diff-no-changes')}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!compact && (
            <fieldset
              aria-label={formatFluentMessage(l10n, 'lanes-diff-filter-changes')}
              className="m-0 inline-flex items-center rounded-md border border-border-subtle bg-surface-panel p-0.5"
            >
              <button
                type="button"
                data-tree-diff-filter="all"
                aria-pressed={filterMode === 'all'}
                onClick={() => setFilterMode('all')}
                className={cn(
                  'rounded px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
                  filterMode === 'all'
                    ? 'bg-accent-primary text-accent-foreground'
                    : 'text-fg-muted hover:text-fg-primary',
                )}
              >
                {formatFluentMessage(l10n, 'lanes-diff-filter-all')}
              </button>
              <button
                type="button"
                data-tree-diff-filter="changes"
                aria-pressed={filterMode === 'changes'}
                onClick={() => setFilterMode('changes')}
                className={cn(
                  'rounded px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
                  filterMode === 'changes'
                    ? 'bg-accent-primary text-accent-foreground'
                    : 'text-fg-muted hover:text-fg-primary',
                )}
              >
                {formatFluentMessage(l10n, 'lanes-diff-filter-changes')}
              </button>
            </fieldset>
          )}

          {hasAnyBranch && (
            <div className="inline-flex items-center gap-0.5">
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-1.5 text-[11px]"
                onClick={handleExpandAll}
              >
                <ChevronsUpDown className="h-3 w-3" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-diff-expand-all')}</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-1.5 text-[11px]"
                onClick={handleCollapseAll}
              >
                <ChevronsDownUp className="h-3 w-3" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-diff-collapse-all')}</span>
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Recursive Tree */}
      {visibleRoots.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border-subtle bg-surface-canvas/50 p-3 text-center text-xs text-fg-muted">
          {formatFluentMessage(l10n, 'lanes-diff-filter-empty')}
        </p>
      ) : (
        <ul className="space-y-1.5">
          {visibleRoots.map((rootNode) => (
            <TreeDiffNodeRow
              key={rootNode.path}
              node={rootNode}
              depth={0}
              expandedPaths={expandedPaths}
              {...(layerTitles !== undefined ? { layerTitles } : {})}
              onTogglePath={handleTogglePath}
              {...(onReferenceStateField !== undefined ? { onReferenceStateField } : {})}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
