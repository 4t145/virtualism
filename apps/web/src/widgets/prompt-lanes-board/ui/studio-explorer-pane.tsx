import { useLocalization } from '@fluent/react';
import {
  casSha256Schema,
  compareUtf16,
  type ExportBundleFormat,
  type LayerId,
  normalizeFolderPath,
  type PendingCodeTrustSummary,
  type PromptLayerDef,
} from '@virtualism/shared';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CloudDownload,
  Download,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPen,
  FolderPlus,
  Image as ImageIcon,
  Layers,
  Loader2,
  MoreHorizontal,
  Package,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { type DragEvent, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  type BundleImportFlowStore,
  CodeTrustDialog,
  scanQrSourceUrlFromBlob,
  UrlImportDialog,
  type UrlImportSuccessInfo,
} from '../../../features/bundle-import.ts';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import type { TavernRpcClient } from '../../../shared/rpc-client.ts';
import { Button, cn, Input } from '../../../shared/ui.ts';
import {
  buildFolderTree,
  collectCatalogTags,
  type FolderTreeNode,
  matchesKindAndFolderAndTags,
  planFolderSubtreeRename,
  resolveLayerKind,
  tryNormalizeFolderPath,
} from '../model/folder-tags.ts';
import { wouldCreateIncludeCycle } from '../model/geometric-matrix.ts';
import type { ActiveLayerEditorState } from '../model/layer-algebra-store.ts';
import { type FolderMoveTarget, MoveFolderDialog } from './move-folder-dialog.tsx';

export interface StudioExplorerPaneProps {
  readonly catalog: readonly PromptLayerDef[];
  readonly activeWork: ActiveLayerEditorState;
  readonly baseEntryIds: readonly LayerId[];
  readonly pendingCodeTrust: readonly PendingCodeTrustSummary[];
  readonly loadingCatalog: boolean;
  readonly deletingLayerId: LayerId | null;
  readonly rpc: TavernRpcClient;
  readonly importStore: BundleImportFlowStore;
  readonly onCreateNewWork: (folder?: string) => void;
  readonly onOpenLayer: (layerId: LayerId) => void;
  readonly onAddBaseLayer: (layerId: LayerId) => void;
  readonly onExportLayer: (layerId: LayerId, format: ExportBundleFormat) => Promise<void>;
  readonly onDeleteLayer: (layer: PromptLayerDef) => Promise<void>;
  readonly onRefreshCatalog: () => void;
  readonly onStatusNotice: (message: string) => void;
}

function sortExplorerLayers(layers: readonly PromptLayerDef[]): readonly PromptLayerDef[] {
  return [...layers].sort((a, b) => {
    const aKind = resolveLayerKind(a);
    const bKind = resolveLayerKind(b);
    if (aKind !== bKind) {
      return aKind === 'vrecipe' ? -1 : 1;
    }
    return compareUtf16(a.title, b.title);
  });
}

interface ExplorerFileRowProps {
  readonly layer: PromptLayerDef;
  readonly depth: number;
  readonly isOpen: boolean;
  readonly canAddAsBase: boolean;
  readonly menuOpen: boolean;
  readonly busy: boolean;
  readonly onOpenLayer: (layerId: LayerId) => void;
  readonly onToggleMenu: (layerId: LayerId) => void;
  readonly onAddBaseLayer: (layerId: LayerId) => void;
  readonly onRequestMove: (layer: PromptLayerDef) => void;
  readonly onExportLayer: (layerId: LayerId, format: ExportBundleFormat) => Promise<void>;
  readonly onDeleteLayer: (layer: PromptLayerDef) => Promise<void>;
  readonly onCloseMenu: () => void;
}

function ExplorerFileRow({
  layer,
  depth,
  isOpen,
  canAddAsBase,
  menuOpen,
  busy,
  onOpenLayer,
  onToggleMenu,
  onAddBaseLayer,
  onRequestMove,
  onExportLayer,
  onDeleteLayer,
  onCloseMenu,
}: ExplorerFileRowProps) {
  const { l10n } = useLocalization();
  const kind = resolveLayerKind(layer);
  const isRecipe = kind === 'vrecipe';
  const indentPadding = Math.min(depth, 5) * 12;

  return (
    <li
      data-explorer-file-row={layer.id}
      className="relative"
      style={indentPadding > 0 ? { paddingLeft: `${indentPadding}px` } : undefined}
    >
      <div
        className={cn(
          'group flex items-center gap-0.5 rounded-md pr-0.5 text-xs transition-colors',
          isOpen
            ? 'bg-accent-primary/15 font-medium text-accent-primary'
            : 'text-fg-secondary hover:bg-surface-elevated hover:text-fg-primary',
        )}
      >
        <button
          type="button"
          data-explorer-file={layer.id}
          data-explorer-file-kind={kind}
          aria-current={isOpen ? 'true' : undefined}
          onClick={() => onOpenLayer(layer.id)}
          className="flex min-w-0 flex-1 items-center gap-1.5 px-2 py-1 text-left cursor-pointer"
        >
          {isRecipe ? (
            <Play
              className={cn(
                'h-3 w-3 shrink-0',
                isOpen ? 'text-accent-primary' : 'text-status-success',
              )}
              aria-hidden="true"
            />
          ) : (
            <Package
              className={cn('h-3 w-3 shrink-0', isOpen ? 'text-accent-primary' : 'text-fg-muted')}
              aria-hidden="true"
            />
          )}
          <span className="truncate">{layer.title}</span>
        </button>

        <div data-explorer-popover-root="true" className="relative shrink-0">
          <button
            type="button"
            data-explorer-file-menu={layer.id}
            aria-expanded={menuOpen}
            aria-label={formatFluentAttribute(l10n, 'lanes-explorer-file-menu-aria', 'aria-label', {
              title: layer.title,
            })}
            title={formatFluentAttribute(l10n, 'lanes-explorer-file-menu-aria', 'title', {
              title: layer.title,
            })}
            onClick={(event) => {
              event.stopPropagation();
              onToggleMenu(layer.id);
            }}
            className={cn(
              'flex h-6 w-6 items-center justify-center rounded text-fg-muted transition-opacity hover:bg-surface-canvas hover:text-fg-primary cursor-pointer',
              menuOpen ? 'opacity-100' : 'opacity-65 group-hover:opacity-100',
            )}
          >
            <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          {menuOpen && (
            <div
              role="menu"
              data-explorer-file-popover={layer.id}
              className="absolute right-0 top-7 z-30 w-44 rounded-lg border border-border-strong bg-surface-panel p-1 text-xs shadow-lg"
            >
              <button
                type="button"
                role="menuitem"
                data-file-action-add-base={layer.id}
                disabled={!canAddAsBase}
                onClick={() => {
                  onAddBaseLayer(layer.id);
                  onCloseMenu();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-elevated disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
              >
                <Layers className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
                <span className="truncate">
                  {formatFluentMessage(l10n, 'lanes-explorer-action-add-base')}
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-file-action-move={layer.id}
                onClick={() => {
                  onRequestMove(layer);
                  onCloseMenu();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-elevated cursor-pointer"
              >
                <FolderInput
                  className="h-3.5 w-3.5 shrink-0 text-fg-secondary"
                  aria-hidden="true"
                />
                <span className="truncate">
                  {formatFluentMessage(l10n, 'lanes-explorer-action-move')}
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-file-action-export={layer.id}
                data-export-format={kind}
                onClick={() => {
                  onCloseMenu();
                  void onExportLayer(layer.id, kind);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-elevated cursor-pointer"
              >
                <Download className="h-3.5 w-3.5 shrink-0 text-fg-secondary" aria-hidden="true" />
                <span className="truncate">
                  {formatFluentMessage(
                    l10n,
                    isRecipe
                      ? 'lanes-explorer-action-export-vrecipe'
                      : 'lanes-explorer-action-export-vlayer',
                  )}
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-file-action-poster={layer.id}
                onClick={() => {
                  onCloseMenu();
                  void onExportLayer(layer.id, 'polyglot-poster');
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-elevated cursor-pointer"
              >
                <ImageIcon className="h-3.5 w-3.5 shrink-0 text-fg-secondary" aria-hidden="true" />
                <span className="truncate">
                  {formatFluentMessage(l10n, 'lanes-explorer-action-export-poster')}
                </span>
              </button>

              <div className="my-1 border-t border-border-subtle" />

              <button
                type="button"
                role="menuitem"
                data-file-action-delete={layer.id}
                disabled={busy}
                onClick={() => {
                  onCloseMenu();
                  void onDeleteLayer(layer);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-status-danger transition-colors hover:bg-status-danger/10 disabled:opacity-45 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {formatFluentMessage(l10n, 'common-action-delete')}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

interface ExplorerFolderBranchProps {
  readonly node: FolderTreeNode;
  readonly filesByFolder: ReadonlyMap<string, readonly PromptLayerDef[]>;
  readonly selectedFolder: string | undefined;
  readonly collapsedPaths: ReadonlySet<string>;
  readonly openLayerId: LayerId | undefined;
  readonly openFileMenuId: LayerId | null;
  readonly deletingLayerId: LayerId | null;
  readonly canAddBaseCheck: (layerId: LayerId) => boolean;
  readonly onToggleCollapse: (path: string) => void;
  readonly onSelectFolder: (path: string) => void;
  readonly onRenameFolder: (node: FolderTreeNode) => void;
  readonly onOpenLayer: (layerId: LayerId) => void;
  readonly onToggleFileMenu: (layerId: LayerId) => void;
  readonly onCloseFileMenu: () => void;
  readonly onAddBaseLayer: (layerId: LayerId) => void;
  readonly onRequestMoveLayer: (layer: PromptLayerDef) => void;
  readonly onExportLayer: (layerId: LayerId, format: ExportBundleFormat) => Promise<void>;
  readonly onDeleteLayer: (layer: PromptLayerDef) => Promise<void>;
}

function ExplorerFolderBranch({
  node,
  filesByFolder,
  selectedFolder,
  collapsedPaths,
  openLayerId,
  openFileMenuId,
  deletingLayerId,
  canAddBaseCheck,
  onToggleCollapse,
  onSelectFolder,
  onRenameFolder,
  onOpenLayer,
  onToggleFileMenu,
  onCloseFileMenu,
  onAddBaseLayer,
  onRequestMoveLayer,
  onExportLayer,
  onDeleteLayer,
}: ExplorerFolderBranchProps) {
  const { l10n } = useLocalization();
  const isCollapsed = collapsedPaths.has(node.path);
  const isSelected = selectedFolder === node.path;
  const directFiles = filesByFolder.get(node.path) ?? [];
  const hasEntries = node.children.length > 0 || directFiles.length > 0;
  const indentPadding = Math.min(node.depth, 5) * 12;

  return (
    <li className="space-y-0.5">
      <div
        style={indentPadding > 0 ? { paddingLeft: `${indentPadding}px` } : undefined}
        className={cn(
          'group flex items-center gap-0.5 rounded-md pr-0.5 text-xs transition-colors',
          isSelected
            ? 'bg-surface-elevated font-medium text-fg-primary'
            : 'text-fg-secondary hover:bg-surface-elevated/70 hover:text-fg-primary',
        )}
      >
        <button
          type="button"
          data-explorer-folder-toggle={node.path}
          aria-expanded={!isCollapsed}
          aria-label={formatFluentAttribute(
            l10n,
            'lanes-explorer-folder-toggle-aria',
            'aria-label',
            {
              name: node.name,
            },
          )}
          onClick={() => onToggleCollapse(node.path)}
          className="flex h-6 w-5 shrink-0 items-center justify-center rounded text-fg-muted hover:text-fg-primary cursor-pointer"
        >
          {isCollapsed ? (
            <ChevronRight className="h-3 w-3" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3 w-3" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          data-explorer-folder={node.path}
          aria-pressed={isSelected}
          onClick={() => onSelectFolder(node.path)}
          className="flex min-w-0 flex-1 items-center gap-1.5 py-1 pr-1 text-left cursor-pointer"
        >
          {!isCollapsed && hasEntries ? (
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
          ) : (
            <Folder className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
          )}
          <span className="truncate">{node.name}</span>
        </button>

        <button
          type="button"
          data-rename-folder-btn={node.path}
          aria-label={formatFluentAttribute(
            l10n,
            'lanes-explorer-rename-folder-aria',
            'aria-label',
            {
              folder: node.path,
            },
          )}
          title={formatFluentAttribute(l10n, 'lanes-explorer-rename-folder-aria', 'title', {
            folder: node.path,
          })}
          onClick={(event) => {
            event.stopPropagation();
            onRenameFolder(node);
          }}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-fg-muted opacity-0 transition-opacity hover:bg-surface-canvas hover:text-fg-primary group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
        >
          <FolderPen className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>

      {!isCollapsed && (
        <ul className="space-y-0.5">
          {node.children.map((child) => (
            <ExplorerFolderBranch
              key={child.path}
              node={child}
              filesByFolder={filesByFolder}
              selectedFolder={selectedFolder}
              collapsedPaths={collapsedPaths}
              openLayerId={openLayerId}
              openFileMenuId={openFileMenuId}
              deletingLayerId={deletingLayerId}
              canAddBaseCheck={canAddBaseCheck}
              onToggleCollapse={onToggleCollapse}
              onSelectFolder={onSelectFolder}
              onRenameFolder={onRenameFolder}
              onOpenLayer={onOpenLayer}
              onToggleFileMenu={onToggleFileMenu}
              onCloseFileMenu={onCloseFileMenu}
              onAddBaseLayer={onAddBaseLayer}
              onRequestMoveLayer={onRequestMoveLayer}
              onExportLayer={onExportLayer}
              onDeleteLayer={onDeleteLayer}
            />
          ))}

          {directFiles.map((layer) => (
            <ExplorerFileRow
              key={layer.id}
              layer={layer}
              depth={node.depth + 1}
              isOpen={openLayerId === layer.id}
              canAddAsBase={canAddBaseCheck(layer.id)}
              menuOpen={openFileMenuId === layer.id}
              busy={deletingLayerId === layer.id}
              onOpenLayer={onOpenLayer}
              onToggleMenu={onToggleFileMenu}
              onAddBaseLayer={onAddBaseLayer}
              onRequestMove={onRequestMoveLayer}
              onExportLayer={onExportLayer}
              onDeleteLayer={onDeleteLayer}
              onCloseMenu={onCloseFileMenu}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * Column 1: Collapsible VS Code / Obsidian-style IDE Resource Explorer.
 * Houses hierarchical folders + nested files, inline drag-and-drop & URL imports,
 * search + `#tag` filtering, and per-file `⋯` overflow menus.
 */
export function StudioExplorerPane({
  catalog,
  activeWork,
  baseEntryIds,
  pendingCodeTrust,
  loadingCatalog,
  deletingLayerId,
  rpc,
  importStore,
  onCreateNewWork,
  onOpenLayer,
  onAddBaseLayer,
  onExportLayer,
  onDeleteLayer,
  onRefreshCatalog,
  onStatusNotice,
}: StudioExplorerPaneProps) {
  const { l10n } = useLocalization();
  const importState = useSyncExternalStore(
    importStore.subscribe,
    importStore.getSnapshot,
    importStore.getSnapshot,
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const [openFileMenuId, setOpenFileMenuId] = useState<LayerId | null>(null);
  const [urlImportOpen, setUrlImportOpen] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [activeTags, setActiveTags] = useState<readonly string[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<string | undefined>(undefined);
  const [customFolders, setCustomFolders] = useState<readonly string[]>([]);
  const [collapsedPaths, setCollapsedPaths] = useState<ReadonlySet<string>>(() => new Set());

  const [creatingFolder, setCreatingFolder] = useState(false);
  const [draftFolderInput, setDraftFolderInput] = useState('');
  const [folderError, setFolderError] = useState<string | null>(null);

  const [moveTarget, setMoveTarget] = useState<FolderMoveTarget | null>(null);
  const [movingFolder, setMovingFolder] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);

  useEffect(() => {
    if (!importMenuOpen && openFileMenuId === null) {
      return undefined;
    }
    const handlePointerDown = (event: MouseEvent): void => {
      if (
        event.target instanceof Element &&
        event.target.closest('[data-explorer-popover-root="true"]') !== null
      ) {
        return;
      }
      setImportMenuOpen(false);
      setOpenFileMenuId(null);
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setImportMenuOpen(false);
        setOpenFileMenuId(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [importMenuOpen, openFileMenuId]);

  const catalogById = useMemo(() => {
    const map = new Map<LayerId, PromptLayerDef>();
    for (const layer of catalog) {
      map.set(layer.id, layer);
    }
    return map;
  }, [catalog]);

  const catalogTags = useMemo(() => collectCatalogTags(catalog), [catalog]);

  const isFiltering = searchQuery.trim().length > 0 || activeTags.length > 0;

  const filteredCatalog = useMemo(
    () =>
      catalog.filter((layer) =>
        matchesKindAndFolderAndTags(layer, {
          tags: activeTags,
          searchQuery,
        }),
      ),
    [catalog, activeTags, searchQuery],
  );

  const allExistingFolders = useMemo(
    () => buildFolderTree(catalog, customFolders).allFolderPaths,
    [catalog, customFolders],
  );

  const visibleFolderTree = useMemo(
    () => buildFolderTree(filteredCatalog, isFiltering ? undefined : customFolders),
    [filteredCatalog, isFiltering, customFolders],
  );

  const { filesByFolder, rootFiles } = useMemo(() => {
    const grouped = new Map<string, PromptLayerDef[]>();
    const roots: PromptLayerDef[] = [];
    for (const layer of filteredCatalog) {
      const normalized = tryNormalizeFolderPath(layer.folder);
      if (normalized === undefined) {
        roots.push(layer);
        continue;
      }
      const bucket = grouped.get(normalized);
      if (bucket !== undefined) {
        bucket.push(layer);
      } else {
        grouped.set(normalized, [layer]);
      }
    }
    const sortedMap = new Map<string, readonly PromptLayerDef[]>();
    for (const [folderPath, items] of grouped.entries()) {
      sortedMap.set(folderPath, sortExplorerLayers(items));
    }
    return {
      filesByFolder: sortedMap,
      rootFiles: sortExplorerLayers(roots),
    };
  }, [filteredCatalog]);

  const openLayerId = !activeWork.isNew ? activeWork.draft.id : undefined;

  const canAddBaseCheck = (layerId: LayerId): boolean => {
    if (layerId === activeWork.draft.id) {
      return false;
    }
    if (baseEntryIds.includes(layerId)) {
      return false;
    }
    return !wouldCreateIncludeCycle(
      activeWork.draft.id,
      layerId,
      catalogById,
      activeWork.draft.includes,
    );
  };

  const handleToggleCollapse = (path: string): void => {
    setCollapsedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  const handleSelectFolder = (path: string): void => {
    setSelectedFolder((prev) => (prev === path ? undefined : path));
    setCollapsedPaths((prev) => {
      if (!prev.has(path)) {
        return prev;
      }
      const next = new Set(prev);
      next.delete(path);
      return next;
    });
  };

  const handleToggleTag = (tag: string): void => {
    setActiveTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag],
    );
  };

  const handleCreateFolderSubmit = (): void => {
    setFolderError(null);
    const trimmed = draftFolderInput.trim();
    if (trimmed.length === 0) {
      return;
    }
    try {
      const normalized = normalizeFolderPath(trimmed);
      if (normalized === undefined) {
        setFolderError(formatFluentMessage(l10n, 'lanes-editor-invalid-folder'));
        return;
      }
      setCustomFolders((prev) => (prev.includes(normalized) ? prev : [...prev, normalized]));
      setSelectedFolder(normalized);
      setDraftFolderInput('');
      setCreatingFolder(false);
    } catch {
      setFolderError(formatFluentMessage(l10n, 'lanes-editor-invalid-folder'));
    }
  };

  const handleFileUpload = async (file: File): Promise<void> => {
    const buffer = await file.arrayBuffer();
    const isImage = file.type.startsWith('image/') || /\.(?:png|jpe?g|webp)$/i.test(file.name);
    await importStore.importFile({
      name: file.name,
      type: file.type,
      bytes: new Uint8Array(buffer),
      ...(isImage ? { scanQrFallback: () => scanQrSourceUrlFromBlob(file) } : {}),
    });
  };

  const handleDrop = (event: DragEvent<HTMLElement>): void => {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files[0];
    if (file !== undefined) {
      void handleFileUpload(file);
    }
  };

  const handleUrlImported = (info: Readonly<UrlImportSuccessInfo>): void => {
    onStatusNotice(
      info.resolvedRemoteInputsCount > 0
        ? formatFluentMessage(l10n, 'bundle-url-import-success-with-deps', {
            pkgName: info.packageName,
            version: info.version,
            layers: info.layerCount,
            deps: info.resolvedRemoteInputsCount,
          })
        : formatFluentMessage(l10n, 'bundle-url-import-success', {
            pkgName: info.packageName,
            version: info.version,
            layers: info.layerCount,
          }),
    );
    onRefreshCatalog();
  };

  const handleConfirmMoveFolder = async (
    target: FolderMoveTarget,
    nextFolder: string,
  ): Promise<void> => {
    setMoveError(null);
    setMovingFolder(true);
    try {
      let totalMoved = 0;
      if (target.kind === 'layer') {
        const res = await rpc.call('layers/moveFolder', {
          layerIds: [target.layerId],
          folder: nextFolder,
        });
        if (!res.ok) {
          setMoveError(res.error.message);
          return;
        }
        totalMoved = res.value.updatedCount;
      } else {
        const plan = planFolderSubtreeRename(
          catalog,
          target.currentFolder,
          nextFolder.length > 0 ? nextFolder : undefined,
        );
        for (const step of plan) {
          const res = await rpc.call('layers/moveFolder', {
            layerIds: [...step.layerIds],
            folder: step.targetFolder,
          });
          if (!res.ok) {
            setMoveError(res.error.message);
            return;
          }
          totalMoved += res.value.updatedCount;
        }

        const oldPrefix = `${target.currentFolder}/`;
        setCustomFolders((prev) => {
          const updated: string[] = [];
          for (const existing of prev) {
            if (existing === target.currentFolder) {
              if (nextFolder.length > 0 && !updated.includes(nextFolder)) {
                updated.push(nextFolder);
              }
            } else if (existing.startsWith(oldPrefix)) {
              const suffix = existing.slice(oldPrefix.length);
              const renamed = nextFolder.length > 0 ? `${nextFolder}/${suffix}` : suffix;
              if (!updated.includes(renamed)) {
                updated.push(renamed);
              }
            } else if (!updated.includes(existing)) {
              updated.push(existing);
            }
          }
          return updated;
        });

        if (selectedFolder === target.currentFolder) {
          setSelectedFolder(nextFolder.length > 0 ? nextFolder : undefined);
        }
      }

      setMoveTarget(null);
      const displayTarget =
        nextFolder.length > 0 ? nextFolder : formatFluentMessage(l10n, 'lanes-explorer-root-name');
      onStatusNotice(
        formatFluentMessage(l10n, 'lanes-folder-moved-notice', {
          count: totalMoved,
          folder: displayTarget,
        }),
      );
      onRefreshCatalog();
    } finally {
      setMovingFolder(false);
    }
  };

  return (
    <aside
      data-studio-explorer="true"
      aria-label={formatFluentMessage(l10n, 'lanes-explorer-heading')}
      onDragOver={(event) => {
        event.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
          return;
        }
        setDragActive(false);
      }}
      onDrop={handleDrop}
      className={cn(
        'flex min-h-0 w-60 shrink-0 flex-col border-r border-border-subtle bg-surface-panel transition-colors',
        dragActive && 'ring-2 ring-inset ring-accent-primary bg-accent-primary/5',
      )}
    >
      {/* Hidden local file input for menu upload */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".vrecipe,.vlayer,.vtavern,.json,.zip,.png,.jpg,.jpeg,.webp"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file !== undefined) {
            void handleFileUpload(file);
          }
          event.target.value = '';
        }}
      />

      {/* Top Compact Action Strip */}
      <div className="flex shrink-0 items-center justify-between gap-1 border-b border-border-subtle px-2.5 py-2">
        <span className="truncate text-xs font-semibold text-fg-primary">
          {formatFluentMessage(l10n, 'lanes-explorer-heading')}
        </span>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-6 gap-0.5 px-1.5 text-[11px]"
            data-explorer-new-btn="true"
            onClick={() => onCreateNewWork(selectedFolder)}
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-explorer-new-btn')}</span>
          </Button>

          <div data-explorer-popover-root="true" className="relative">
            <Button
              variant={importMenuOpen ? 'secondary' : 'ghost'}
              size="sm"
              className="h-6 gap-0.5 px-1.5 text-[11px]"
              data-explorer-import-btn="true"
              aria-expanded={importMenuOpen}
              onClick={() => {
                setOpenFileMenuId(null);
                setImportMenuOpen((prev) => !prev);
              }}
            >
              <span>{formatFluentMessage(l10n, 'lanes-explorer-import-btn')}</span>
              <ChevronDown className="h-3 w-3" aria-hidden="true" />
            </Button>

            {importMenuOpen && (
              <div
                role="menu"
                data-explorer-import-menu="true"
                className="absolute right-0 top-7 z-30 w-48 rounded-lg border border-border-strong bg-surface-panel p-1 text-xs shadow-lg"
              >
                <button
                  type="button"
                  role="menuitem"
                  data-import-local-file="true"
                  onClick={() => {
                    setImportMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-elevated cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
                  <span className="truncate">
                    {formatFluentMessage(l10n, 'lanes-explorer-import-local')}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-open-url-import="true"
                  onClick={() => {
                    setImportMenuOpen(false);
                    setUrlImportOpen(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-elevated cursor-pointer"
                >
                  <CloudDownload
                    className="h-3.5 w-3.5 shrink-0 text-accent-primary"
                    aria-hidden="true"
                  />
                  <span className="truncate">
                    {formatFluentMessage(l10n, 'lanes-explorer-import-url')}
                  </span>
                </button>

                <div className="my-1 border-t border-border-subtle" />

                <button
                  type="button"
                  role="menuitem"
                  data-explorer-new-folder="true"
                  onClick={() => {
                    setImportMenuOpen(false);
                    setFolderError(null);
                    setDraftFolderInput(selectedFolder !== undefined ? `${selectedFolder}/` : '');
                    setCreatingFolder(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-elevated cursor-pointer"
                >
                  <FolderPlus
                    className="h-3.5 w-3.5 shrink-0 text-fg-secondary"
                    aria-hidden="true"
                  />
                  <span className="truncate">
                    {formatFluentMessage(l10n, 'lanes-explorer-new-folder')}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-explorer-refresh-btn="true"
                  disabled={loadingCatalog}
                  onClick={() => {
                    setImportMenuOpen(false);
                    onRefreshCatalog();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-elevated disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw
                    className={cn(
                      'h-3.5 w-3.5 shrink-0 text-fg-secondary',
                      loadingCatalog && 'animate-spin',
                    )}
                    aria-hidden="true"
                  />
                  <span className="truncate">
                    {formatFluentMessage(l10n, 'lanes-explorer-refresh')}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Inline New Folder Input (on demand) */}
      {creatingFolder && (
        <div
          data-explorer-new-folder-form="true"
          className="shrink-0 space-y-1.5 border-b border-border-subtle bg-surface-canvas px-2 py-2 text-xs"
        >
          <div className="flex items-center gap-1">
            <Input
              data-explorer-new-folder-input="true"
              value={draftFolderInput}
              onChange={(event) => {
                setDraftFolderInput(event.target.value);
                setFolderError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  handleCreateFolderSubmit();
                } else if (event.key === 'Escape') {
                  setCreatingFolder(false);
                  setFolderError(null);
                }
              }}
              placeholder={formatFluentAttribute(
                l10n,
                'lanes-explorer-new-folder-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(
                l10n,
                'lanes-explorer-new-folder-input',
                'aria-label',
              )}
              className="h-7 text-xs"
            />
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 shrink-0"
              aria-label={formatFluentMessage(l10n, 'common-action-cancel')}
              onClick={() => {
                setCreatingFolder(false);
                setFolderError(null);
              }}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
          {folderError !== null && <p className="text-[11px] text-status-danger">{folderError}</p>}
          <Button
            variant="secondary"
            size="sm"
            className="h-6 w-full text-[11px]"
            data-explorer-new-folder-confirm="true"
            disabled={draftFolderInput.trim().length === 0}
            onClick={handleCreateFolderSubmit}
          >
            {formatFluentMessage(l10n, 'lanes-explorer-create-folder-confirm')}
          </Button>
        </div>
      )}

      {/* Compact Inline Import Status Pill (only visible during/after an upload) */}
      {importState.kind !== 'idle' && importState.kind !== 'awaiting-code-trust' && (
        <div
          data-explorer-import-status={importState.kind}
          className="shrink-0 space-y-1.5 border-b border-border-subtle bg-surface-canvas px-2.5 py-2 text-[11px]"
        >
          <div className="flex items-start justify-between gap-1.5">
            <div className="flex min-w-0 items-center gap-1.5">
              {importState.kind === 'uploading' ||
              (importState.kind === 'remote-fallback' && importState.qrScanning) ? (
                <Loader2
                  className="h-3.5 w-3.5 shrink-0 animate-spin text-accent-primary"
                  aria-hidden="true"
                />
              ) : importState.kind === 'imported' ? (
                <CheckCircle2
                  className="h-3.5 w-3.5 shrink-0 text-status-success"
                  aria-hidden="true"
                />
              ) : importState.kind === 'rejected' ? (
                <ShieldAlert
                  className="h-3.5 w-3.5 shrink-0 text-status-danger"
                  aria-hidden="true"
                />
              ) : (
                <QrCode className="h-3.5 w-3.5 shrink-0 text-status-warning" aria-hidden="true" />
              )}
              <span className="min-w-0 truncate text-fg-secondary">
                {importState.kind === 'uploading'
                  ? formatFluentMessage(l10n, 'bundle-dropzone-uploading', {
                      fileName: importState.fileName,
                    })
                  : importState.kind === 'imported'
                    ? formatFluentMessage(l10n, 'bundle-dropzone-imported', {
                        pkgName: importState.packageName,
                        version: importState.version,
                      })
                    : importState.kind === 'rejected'
                      ? formatFluentMessage(l10n, 'bundle-dropzone-rejected', {
                          code: importState.code,
                          message: importState.message,
                        })
                      : importState.qrScanning
                        ? formatFluentMessage(l10n, 'bundle-dropzone-qr-scanning')
                        : importState.sourceUrl !== undefined
                          ? formatFluentMessage(l10n, 'bundle-dropzone-fallback-found', {
                              url: importState.sourceUrl,
                            })
                          : formatFluentMessage(l10n, 'bundle-dropzone-fallback-missing')}
              </span>
            </div>
            {importState.kind !== 'uploading' && (
              <button
                type="button"
                aria-label={formatFluentMessage(l10n, 'common-action-close')}
                onClick={() => importStore.reset()}
                className="shrink-0 rounded p-0.5 text-fg-muted hover:text-fg-primary cursor-pointer"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>

          {importState.kind === 'remote-fallback' &&
            !importState.qrScanning &&
            importState.sourceUrl !== undefined && (
              <Button
                variant="secondary"
                size="sm"
                className="h-6 w-full text-[11px]"
                data-explorer-pull-remote="true"
                onClick={() => {
                  const url = importState.sourceUrl;
                  if (url === undefined) {
                    return;
                  }
                  const parsedSha =
                    importState.expectedSha256 !== undefined
                      ? casSha256Schema.safeParse(importState.expectedSha256)
                      : undefined;
                  void importStore.importFromUrl({
                    url,
                    ...(parsedSha?.success ? { expectedSha256: parsedSha.data } : {}),
                  });
                }}
              >
                <CloudDownload className="h-3 w-3" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'bundle-dropzone-pull-remote')}</span>
              </Button>
            )}
        </div>
      )}

      {/* Pending Code Trust Review Pill */}
      {pendingCodeTrust.length > 0 && pendingCodeTrust[0] !== undefined && (
        <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-status-warning/40 bg-status-warning/10 px-2.5 py-1.5 text-[11px]">
          <span className="truncate text-status-warning">
            {formatFluentMessage(l10n, 'lanes-explorer-pending-trust', {
              count: pendingCodeTrust.length,
            })}
          </span>
          <Button
            variant="outline"
            size="sm"
            className="h-5 shrink-0 px-1.5 text-[10px]"
            onClick={() => {
              const first = pendingCodeTrust[0];
              if (first !== undefined) {
                importStore.presentPendingTrust(first);
              }
            }}
          >
            {formatFluentMessage(l10n, 'lanes-explorer-review-trust')}
          </Button>
        </div>
      )}

      {/* Search & #Tag Filter Strip */}
      <div className="shrink-0 space-y-1.5 border-b border-border-subtle px-2 py-2">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted"
            aria-hidden="true"
          />
          <Input
            data-explorer-search="true"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder={formatFluentAttribute(l10n, 'lanes-explorer-search-input', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'lanes-explorer-search-input', 'aria-label')}
            className="h-7 pl-7 pr-6 text-xs"
          />
          {searchQuery.length > 0 && (
            <button
              type="button"
              aria-label={formatFluentMessage(l10n, 'common-action-close')}
              onClick={() => setSearchQuery('')}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-fg-muted hover:text-fg-primary cursor-pointer"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>

        {catalogTags.length > 0 && (
          <div data-explorer-tag-bar="true" className="flex flex-wrap items-center gap-1">
            {catalogTags.map((entry) => {
              const active = activeTags.includes(entry.tag);
              return (
                <button
                  key={entry.tag}
                  type="button"
                  data-explorer-tag={entry.tag}
                  aria-pressed={active}
                  onClick={() => handleToggleTag(entry.tag)}
                  className={cn(
                    'rounded border px-1.5 py-0.5 text-[10px] transition-colors cursor-pointer',
                    active
                      ? 'border-accent-primary bg-accent-primary/15 font-medium text-accent-primary'
                      : 'border-border-subtle bg-surface-canvas text-fg-muted hover:border-border-strong hover:text-fg-primary',
                  )}
                >
                  {formatFluentMessage(l10n, 'lanes-editor-tag-pill', { tag: entry.tag })}
                </button>
              );
            })}
            {activeTags.length > 0 && (
              <button
                type="button"
                onClick={() => setActiveTags([])}
                className="px-1 text-[10px] text-fg-muted underline-offset-2 hover:text-fg-primary hover:underline cursor-pointer"
              >
                {formatFluentMessage(l10n, 'lanes-explorer-clear-tags')}
              </button>
            )}
          </div>
        )}
      </div>

      {/* VS Code-Style Nested Folder & File Tree */}
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5">
        {visibleFolderTree.roots.length === 0 && rootFiles.length === 0 ? (
          <p className="px-2 py-4 text-center text-[11px] leading-relaxed text-fg-muted">
            {formatFluentMessage(l10n, 'lanes-explorer-empty')}
          </p>
        ) : (
          <ul className="space-y-0.5">
            {visibleFolderTree.roots.map((node) => (
              <ExplorerFolderBranch
                key={node.path}
                node={node}
                filesByFolder={filesByFolder}
                selectedFolder={selectedFolder}
                collapsedPaths={collapsedPaths}
                openLayerId={openLayerId}
                openFileMenuId={openFileMenuId}
                deletingLayerId={deletingLayerId}
                canAddBaseCheck={canAddBaseCheck}
                onToggleCollapse={handleToggleCollapse}
                onSelectFolder={handleSelectFolder}
                onRenameFolder={(targetNode) => {
                  setMoveError(null);
                  setMoveTarget({
                    kind: 'rename-folder',
                    currentFolder: targetNode.path,
                    itemCount: targetNode.totalCount,
                  });
                }}
                onOpenLayer={onOpenLayer}
                onToggleFileMenu={(id) => {
                  setImportMenuOpen(false);
                  setOpenFileMenuId((prev) => (prev === id ? null : id));
                }}
                onCloseFileMenu={() => setOpenFileMenuId(null)}
                onAddBaseLayer={onAddBaseLayer}
                onRequestMoveLayer={(layer) => {
                  setMoveError(null);
                  setMoveTarget({
                    kind: 'layer',
                    layerId: layer.id,
                    layerTitle: layer.title,
                    ...(layer.folder !== undefined ? { currentFolder: layer.folder } : {}),
                  });
                }}
                onExportLayer={onExportLayer}
                onDeleteLayer={onDeleteLayer}
              />
            ))}

            {rootFiles.map((layer) => (
              <ExplorerFileRow
                key={layer.id}
                layer={layer}
                depth={0}
                isOpen={openLayerId === layer.id}
                canAddAsBase={canAddBaseCheck(layer.id)}
                menuOpen={openFileMenuId === layer.id}
                busy={deletingLayerId === layer.id}
                onOpenLayer={onOpenLayer}
                onToggleMenu={(id) => {
                  setImportMenuOpen(false);
                  setOpenFileMenuId((prev) => (prev === id ? null : id));
                }}
                onAddBaseLayer={onAddBaseLayer}
                onRequestMove={(targetLayer) => {
                  setMoveError(null);
                  setMoveTarget({
                    kind: 'layer',
                    layerId: targetLayer.id,
                    layerTitle: targetLayer.title,
                    ...(targetLayer.folder !== undefined
                      ? { currentFolder: targetLayer.folder }
                      : {}),
                  });
                }}
                onExportLayer={onExportLayer}
                onDeleteLayer={onDeleteLayer}
                onCloseMenu={() => setOpenFileMenuId(null)}
              />
            ))}
          </ul>
        )}
      </div>

      {/* Selected Folder Footer Indicator (subtle context pill when a folder is selected) */}
      {selectedFolder !== undefined && (
        <div className="flex shrink-0 items-center justify-between gap-1.5 border-t border-border-subtle bg-surface-canvas/70 px-2.5 py-1 text-[10px] text-fg-muted">
          <span className="truncate font-mono">{selectedFolder}</span>
          <button
            type="button"
            aria-label={formatFluentMessage(l10n, 'common-action-close')}
            onClick={() => setSelectedFolder(undefined)}
            className="shrink-0 rounded p-0.5 hover:text-fg-primary cursor-pointer"
          >
            <X className="h-2.5 w-2.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Dialogs owned by Explorer */}
      <UrlImportDialog
        open={urlImportOpen}
        onOpenChange={setUrlImportOpen}
        rpc={rpc}
        {...(selectedFolder !== undefined ? { defaultTargetFolder: selectedFolder } : {})}
        existingFolders={allExistingFolders}
        onImported={handleUrlImported}
        onRequiresCodeTrust={(pending) => importStore.presentPendingTrust(pending)}
      />

      <MoveFolderDialog
        target={moveTarget}
        existingFolders={allExistingFolders}
        busy={movingFolder}
        errorMessage={moveError}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setMoveTarget(null);
            setMoveError(null);
          }
        }}
        onConfirm={handleConfirmMoveFolder}
      />

      <CodeTrustDialog store={importStore} />
    </aside>
  );
}
