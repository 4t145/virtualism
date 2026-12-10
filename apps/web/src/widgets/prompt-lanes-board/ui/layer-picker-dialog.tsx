import { useLocalization } from '@fluent/react';
import type { LayerId, PromptLayerDef } from '@virtualism/shared';
import {
  Anchor,
  Check,
  Cpu,
  Database,
  Folder,
  FolderOpen,
  Package,
  Play,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../shared/ui.ts';
import {
  buildFolderTree,
  collectCatalogTags,
  type LibraryFolderSelection,
  type LibraryKindFilter,
  matchesKindAndFolderAndTags,
  resolveLayerKind,
} from '../model/folder-tags.ts';
import {
  computeLayerOccupancy,
  type GeometricOperator,
  wouldCreateIncludeCycle,
} from '../model/geometric-matrix.ts';
import type { ActiveLayerEditorState } from '../model/layer-algebra-store.ts';

export type LayerPickerMode = 'add-base' | 'open-doc';

export interface LayerPickerDialogProps {
  readonly open: boolean;
  readonly mode: LayerPickerMode;
  readonly onOpenChange: (open: boolean) => void;
  readonly catalog: readonly PromptLayerDef[];
  readonly activeWork: ActiveLayerEditorState;
  readonly baseEntryIds: readonly LayerId[];
  readonly deletingLayerId: LayerId | null;
  readonly onAddBaseLayer: (layerId: LayerId) => void;
  readonly onOpenLayerAsWork: (layerId: LayerId) => void;
  readonly onDeleteLayer: (layer: PromptLayerDef) => Promise<void>;
}

const FOLDER_FILTER_ALL = '__all__';
const FOLDER_FILTER_ROOT = '__root__';

function domainBadgeVariant(op: GeometricOperator): 'accent' | 'warning' | 'danger' | 'muted' {
  if (op === 'cutout') {
    return 'danger';
  }
  if (op === 'blend') {
    return 'warning';
  }
  if (op === 'opaque') {
    return 'accent';
  }
  return 'muted';
}

export function LayerPickerDialog({
  open,
  mode,
  onOpenChange,
  catalog,
  activeWork,
  baseEntryIds,
  deletingLayerId,
  onAddBaseLayer,
  onOpenLayerAsWork,
  onDeleteLayer,
}: LayerPickerDialogProps) {
  const { l10n } = useLocalization();
  const [kindFilter, setKindFilter] = useState<LibraryKindFilter>('all');
  const [folderSelectValue, setFolderSelectValue] = useState<string>(FOLDER_FILTER_ALL);
  const [activeTags, setActiveTags] = useState<readonly string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');

  // Full catalog map for accurate transitive include cycle checks
  const byId = useMemo(() => {
    const map = new Map<LayerId, PromptLayerDef>();
    for (const layer of catalog) {
      map.set(layer.id, layer);
    }
    return map;
  }, [catalog]);

  // Only expose top-level Shared Library modules and Projects (hide internal project-local layers)
  const pickableCatalog = useMemo(
    () => catalog.filter((layer) => layer.ownerProjectId === undefined),
    [catalog],
  );

  const folderTree = useMemo(() => buildFolderTree(pickableCatalog), [pickableCatalog]);
  const catalogTags = useMemo(() => collectCatalogTags(pickableCatalog), [pickableCatalog]);

  const folderSelection = useMemo<LibraryFolderSelection>(() => {
    if (folderSelectValue === FOLDER_FILTER_ALL) {
      return { kind: 'all' };
    }
    if (folderSelectValue === FOLDER_FILTER_ROOT) {
      return { kind: 'root' };
    }
    return { kind: 'folder', path: folderSelectValue };
  }, [folderSelectValue]);

  const filteredLayers = useMemo(
    () =>
      pickableCatalog.filter((layer) =>
        matchesKindAndFolderAndTags(layer, {
          kind: kindFilter,
          folder: folderSelection,
          tags: activeTags,
          searchQuery,
        }),
      ),
    [pickableCatalog, kindFilter, folderSelection, activeTags, searchQuery],
  );

  const toggleTag = (tag: string): void => {
    setActiveTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag],
    );
  };

  const isAddBaseMode = mode === 'add-base';

  const kindOptions: readonly { readonly key: LibraryKindFilter; readonly labelId: string }[] = [
    { key: 'all', labelId: 'lanes-catalog-filter-all' },
    { key: 'vrecipe', labelId: 'lanes-catalog-filter-vrecipe' },
    { key: 'vlayer', labelId: 'lanes-catalog-filter-vlayer' },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-layer-picker-dialog="true"
        data-layer-picker-mode={mode}
        className="flex max-h-[85vh] max-w-2xl flex-col gap-3.5 overflow-hidden"
      >
        <DialogHeader>
          <DialogTitle>
            {formatFluentMessage(
              l10n,
              isAddBaseMode ? 'lanes-picker-base-title' : 'lanes-picker-open-title',
            )}
          </DialogTitle>
          <DialogDescription>
            {formatFluentMessage(
              l10n,
              isAddBaseMode ? 'lanes-picker-base-desc' : 'lanes-picker-open-desc',
            )}
          </DialogDescription>
        </DialogHeader>

        {/* Search + Kind Tabs + Folder Select + #Tag Chips */}
        <div className="space-y-2.5">
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_200px]">
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-fg-muted"
                aria-hidden="true"
              />
              <Input
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-catalog-search-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(l10n, 'lanes-catalog-search-input', 'aria-label')}
                className="h-9 pl-8 text-xs"
              />
            </div>

            <Select value={folderSelectValue} onValueChange={setFolderSelectValue}>
              <SelectTrigger
                aria-label={formatFluentMessage(l10n, 'lanes-picker-folder-filter-aria')}
                className="h-9 text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={FOLDER_FILTER_ALL}>
                  {formatFluentMessage(l10n, 'lanes-picker-folder-all')}
                </SelectItem>
                <SelectItem value={FOLDER_FILTER_ROOT}>
                  {formatFluentMessage(l10n, 'lanes-picker-folder-root')}
                </SelectItem>
                {folderTree.allFolderPaths.map((path) => (
                  <SelectItem key={path} value={path}>
                    {path}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <fieldset
              className="flex flex-wrap gap-1 border-0 p-0"
              aria-label={formatFluentMessage(l10n, 'lanes-catalog-heading')}
            >
              {kindOptions.map((opt) => {
                const active = kindFilter === opt.key;
                return (
                  <Button
                    key={opt.key}
                    variant={active ? 'default' : 'ghost'}
                    size="sm"
                    className="h-7 px-2.5 text-xs"
                    aria-pressed={active}
                    onClick={() => setKindFilter(opt.key)}
                  >
                    {opt.key === 'vrecipe' && <Play className="h-3 w-3" aria-hidden="true" />}
                    {opt.key === 'vlayer' && <Package className="h-3 w-3" aria-hidden="true" />}
                    <span>{formatFluentMessage(l10n, opt.labelId)}</span>
                  </Button>
                );
              })}
            </fieldset>
            <Badge variant="muted" className="font-mono text-[11px]">
              {filteredLayers.length}
            </Badge>
          </div>

          {catalogTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {catalogTags.map((entry) => {
                const active = activeTags.includes(entry.tag);
                return (
                  <button
                    key={entry.tag}
                    type="button"
                    data-picker-tag={entry.tag}
                    aria-pressed={active}
                    onClick={() => toggleTag(entry.tag)}
                    className={cn(
                      'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] transition-colors cursor-pointer',
                      active
                        ? 'border-accent-primary bg-accent-primary text-accent-foreground font-medium'
                        : 'border-border-subtle bg-surface-canvas text-fg-secondary hover:border-border-strong',
                    )}
                  >
                    {formatFluentMessage(l10n, 'lanes-editor-tag-pill', { tag: entry.tag })}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Scrollable Layer Cards */}
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          {filteredLayers.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border-subtle bg-surface-canvas/50 p-6 text-center text-xs text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-catalog-empty')}
            </p>
          ) : (
            <ul className="space-y-2">
              {filteredLayers.map((layer) => {
                const isCurrentWork =
                  (!activeWork.isNew && activeWork.originalId === layer.id) ||
                  activeWork.draft.id === layer.id;
                const inBaseStack = baseEntryIds.includes(layer.id);
                const occupancy = computeLayerOccupancy(layer);
                const includeCount = layer.includes?.length ?? 0;
                const kind = resolveLayerKind(layer);
                const isRecipe = kind === 'vrecipe';
                const causesCycle =
                  !isCurrentWork &&
                  wouldCreateIncludeCycle(
                    activeWork.draft.id,
                    layer.id,
                    byId,
                    activeWork.draft.includes,
                  );

                const domains: readonly {
                  readonly key: 'sections' | 'triggers' | 'state' | 'capabilities';
                  readonly op: GeometricOperator;
                  readonly labelKey: string;
                }[] = [
                  {
                    key: 'sections',
                    op: occupancy.sections,
                    labelKey: 'lanes-dot-sections-title',
                  },
                  {
                    key: 'triggers',
                    op: occupancy.triggers,
                    labelKey: 'lanes-dot-triggers-title',
                  },
                  { key: 'state', op: occupancy.state, labelKey: 'lanes-dot-state-title' },
                  {
                    key: 'capabilities',
                    op: occupancy.capabilities,
                    labelKey: 'lanes-dot-capabilities-title',
                  },
                ];

                return (
                  <li
                    key={layer.id}
                    data-catalog-layer-id={layer.id}
                    className={cn(
                      'flex flex-col gap-2 rounded-lg border p-3 text-xs transition-colors',
                      isCurrentWork
                        ? 'border-accent-primary/60 bg-accent-primary/10'
                        : 'border-border-subtle bg-surface-canvas hover:border-border-strong',
                    )}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-fg-primary">{layer.title}</span>
                          <Badge
                            variant={isRecipe ? 'success' : 'muted'}
                            className="px-1.5 py-0 text-[10px]"
                          >
                            {formatFluentMessage(
                              l10n,
                              isRecipe ? 'lanes-studio-badge-vrecipe' : 'lanes-studio-badge-vlayer',
                            )}
                          </Badge>
                          {layer.folder !== undefined && (
                            <Badge
                              variant="muted"
                              className="gap-1 px-1.5 py-0 font-mono text-[10px]"
                            >
                              <Folder
                                className="h-2.5 w-2.5 text-accent-primary"
                                aria-hidden="true"
                              />
                              <span>{layer.folder}</span>
                            </Badge>
                          )}
                          {includeCount > 0 && (
                            <Badge variant="muted" className="px-1.5 py-0 font-mono text-[10px]">
                              {formatFluentMessage(l10n, 'lanes-recipes-deps-badge', {
                                count: includeCount,
                              })}
                            </Badge>
                          )}
                        </div>

                        {layer.tags !== undefined && layer.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {layer.tags.map((tag) => (
                              <span
                                key={tag}
                                className="rounded bg-surface-panel px-1.5 py-0.5 text-[10px] text-fg-muted"
                              >
                                {formatFluentMessage(l10n, 'lanes-editor-tag-pill', { tag })}
                              </span>
                            ))}
                          </div>
                        )}

                        {layer.summary !== undefined && layer.summary.trim().length > 0 && (
                          <p className="line-clamp-2 text-[11px] leading-relaxed text-fg-secondary">
                            {layer.summary}
                          </p>
                        )}
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        {isAddBaseMode ? (
                          isCurrentWork ? (
                            <Badge variant="accent" className="px-2 py-1 text-[11px]">
                              {formatFluentMessage(l10n, 'lanes-picker-current-self-badge')}
                            </Badge>
                          ) : inBaseStack ? (
                            <Badge variant="success" className="gap-1 px-2 py-1 text-[11px]">
                              <Check className="h-3 w-3" aria-hidden="true" />
                              <span>{formatFluentMessage(l10n, 'lanes-picker-in-base-badge')}</span>
                            </Badge>
                          ) : causesCycle ? (
                            <Badge variant="danger" className="px-2 py-1 text-[11px]">
                              {formatFluentMessage(l10n, 'lanes-picker-cycle-blocked')}
                            </Badge>
                          ) : (
                            <Button
                              variant="default"
                              size="sm"
                              className="h-7 px-2.5 text-xs"
                              data-picker-add-base={layer.id}
                              onClick={() => onAddBaseLayer(layer.id)}
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{formatFluentMessage(l10n, 'lanes-picker-add-base-btn')}</span>
                            </Button>
                          )
                        ) : (
                          <>
                            {!activeWork.isNew && activeWork.originalId === layer.id ? (
                              <Badge variant="success" className="gap-1 px-2 py-1 text-[11px]">
                                <Check className="h-3 w-3" aria-hidden="true" />
                                <span>
                                  {formatFluentMessage(l10n, 'lanes-picker-currently-open-badge')}
                                </span>
                              </Badge>
                            ) : (
                              <Button
                                variant="default"
                                size="sm"
                                className="h-7 px-2.5 text-xs"
                                data-picker-open-doc={layer.id}
                                onClick={() => {
                                  onOpenLayerAsWork(layer.id);
                                  onOpenChange(false);
                                }}
                              >
                                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>
                                  {formatFluentMessage(l10n, 'lanes-picker-open-doc-btn')}
                                </span>
                              </Button>
                            )}

                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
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
                              <Trash2
                                className="h-3.5 w-3.5 text-status-danger"
                                aria-hidden="true"
                              />
                            </Button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* 4-Domain Occupancy Badges */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {domains.map((domain) => {
                        const active = domain.op !== 'transparent';
                        return (
                          <Badge
                            key={domain.key}
                            variant={domainBadgeVariant(domain.op)}
                            className={cn('gap-1 px-1.5 py-0 text-[10px]', !active && 'opacity-45')}
                          >
                            {domain.key === 'sections' && (
                              <Anchor className="h-2.5 w-2.5" aria-hidden="true" />
                            )}
                            {domain.key === 'triggers' && (
                              <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                            )}
                            {domain.key === 'state' && (
                              <Database className="h-2.5 w-2.5" aria-hidden="true" />
                            )}
                            {domain.key === 'capabilities' && (
                              <Cpu className="h-2.5 w-2.5" aria-hidden="true" />
                            )}
                            <span>{formatFluentMessage(l10n, domain.labelKey)}</span>
                          </Badge>
                        );
                      })}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <DialogFooter>
          <Button variant="secondary" size="sm" onClick={() => onOpenChange(false)}>
            {formatFluentMessage(l10n, 'common-action-close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
