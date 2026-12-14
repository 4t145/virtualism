import { useLocalization } from '@fluent/react';
import {
  casSha256Schema,
  compareUtf16,
  type ExportBundleFormat,
  formatCasMention,
  formatFileMention,
  formatLayerMention,
  formatProjectMention,
  isProjectLocalLayer,
  isSharedLibraryLayer,
  isTopLevelProject,
  type LayerId,
  type MediaAssetSummary,
  normalizeFolderPath,
  type PendingCodeTrustSummary,
  type PromptLayerDef,
} from '@virtualism/shared';
import {
  AtSign,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CloudDownload,
  CopyPlus,
  Download,
  FileAudio,
  FileCode2,
  FilePlus2,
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
  PackagePlus,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Share2,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  type ChangeEvent,
  type CSSProperties,
  type DragEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { ImageGenDialog } from '../../../entities/image-gen.ts';
import {
  type BundleImportFlowStore,
  CodeTrustDialog,
  scanQrSourceUrlFromBlob,
  UrlImportDialog,
  type UrlImportSuccessInfo,
} from '../../../features/bundle-import.ts';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { resolveCasAssetUrl, type TavernRpcClient } from '../../../shared/rpc-client.ts';
import { Button, cn, Input } from '../../../shared/ui.ts';
import {
  buildFolderTree,
  type FolderTreeNode,
  matchesKindAndFolderAndTags,
  planFolderSubtreeRename,
  resolveLayerKind,
  tryNormalizeFolderPath,
} from '../model/folder-tags.ts';
import { wouldCreateIncludeCycle } from '../model/geometric-matrix.ts';
import type { ActiveLayerEditorState, StudioStackFocus } from '../model/layer-algebra-store.ts';
import { readPersistedWorkspace, writePersistedWorkspace } from '../model/workspace-persistence.ts';
import { AiReferenceButton } from './ai-reference-button.tsx';
import { type FolderMoveTarget, MoveFolderDialog } from './move-folder-dialog.tsx';

export type ExplorerSectionKind = 'projects' | 'library';

export type ExplorerCustomFoldersBySection = Readonly<
  Record<ExplorerSectionKind, readonly string[]>
>;

export interface StudioExplorerPaneProps {
  readonly catalog: readonly PromptLayerDef[];
  readonly activeWork: ActiveLayerEditorState;
  readonly focus: StudioStackFocus;
  readonly baseEntryIds: readonly LayerId[];
  readonly pendingCodeTrust: readonly PendingCodeTrustSummary[];
  readonly loadingCatalog: boolean;
  readonly creatingItem?: boolean;
  readonly deletingLayerId: LayerId | null;
  readonly rpc: TavernRpcClient;
  readonly importStore: BundleImportFlowStore;
  readonly customFoldersBySection?: ExplorerCustomFoldersBySection;
  readonly onCustomFoldersChange?: (next: ExplorerCustomFoldersBySection) => void;
  readonly onCreateProject: (folder?: string) => Promise<void>;
  readonly onCreateLibraryLayer: (folder?: string) => Promise<void>;
  readonly onCreateLocalLayerForProject: (projectId: LayerId) => Promise<void>;
  readonly onOpenLayer: (layerId: LayerId) => void;
  readonly onOpenProjectLocalLayer: (projectId: LayerId, localLayerId: LayerId) => void;
  readonly onAddBaseLayer: (layerId: LayerId) => void;
  readonly onForkIntoCurrentProject: (layerId: LayerId) => Promise<void>;
  readonly onPublishLocalToLibrary: (layerId: LayerId) => Promise<void>;
  readonly onSaveLayerAsModule?: (layer: PromptLayerDef) => void;
  readonly onSaveLocalAsModule?: (projectId: LayerId, layer: PromptLayerDef) => void;
  readonly onExportLayer: (layerId: LayerId, format: ExportBundleFormat) => Promise<void>;
  readonly onDeleteLayer: (layer: PromptLayerDef) => Promise<void>;
  readonly onLayersMovedFolder?: (layerIds: readonly LayerId[], folder: string) => void;
  readonly onRefreshCatalog: () => void;
  readonly mediaAssets?: readonly MediaAssetSummary[];
  /** Full workspace media list (across all projects) to power the optional "All" toggle. */
  readonly allMediaAssets?: readonly MediaAssetSummary[];
  /** Currently active owning project ID for direct uploads and Explorer AI image generation. */
  readonly activeProjectId?: LayerId;
  readonly onMediaAssetsChanged?: () => void;
  readonly onOpenWorkspaceFile?: (relPath: string) => void;
  readonly onReferenceInAiChat?: (mention: string) => void;
  readonly onOpenSettings?: () => void;
  readonly onStatusNotice: (message: string) => void;
  readonly onActionError?: (message: string) => void;
}

type FloatingMenuKind = 'root' | 'local';

interface DraggingExplorerLayer {
  readonly layerId: LayerId;
  readonly section: ExplorerSectionKind;
}

const EXPLORER_LAYER_DRAG_MIME = 'application/x-virtualism-explorer-layer';
const ACCEPTED_EXPLORER_MEDIA_ATTR =
  'image/png,image/jpeg,image/webp,image/gif,image/svg+xml,audio/mpeg,audio/ogg,audio/wav,audio/webm';
const SUPPORTED_EXPLORER_IMAGE_MIMES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/svg+xml',
]);
const FILE_POPOVER_WIDTH_PX = 192;
const LOCAL_POPOVER_WIDTH_PX = 176;
const FILE_POPOVER_EST_HEIGHT_PX = 292;
const LOCAL_POPOVER_EST_HEIGHT_PX = 172;
const POPOVER_VIEWPORT_MARGIN_PX = 8;
const POPOVER_TRIGGER_GAP_PX = 4;

function isSupportedExplorerMediaFile(file: File): boolean {
  const mime = file.type.trim().toLowerCase();
  if (SUPPORTED_EXPLORER_IMAGE_MIMES.has(mime) || mime.startsWith('audio/')) {
    return true;
  }
  if (mime.length === 0) {
    return /\.(?:png|jpe?g|webp|gif|svg|mp3|ogg|wav|webm)$/i.test(file.name.toLowerCase());
  }
  return false;
}

async function encodeExplorerFileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, offset + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

function hasExplorerLayerDragMime(event: DragEvent<HTMLElement>): boolean {
  const types = event.dataTransfer?.types;
  if (types === undefined) {
    return false;
  }
  return Array.from(types).includes(EXPLORER_LAYER_DRAG_MIME);
}

interface FloatingMenuState {
  readonly layerId: LayerId;
  readonly style: Readonly<CSSProperties>;
}

/**
 * Computes viewport-fixed popover coordinates anchored to the row menu trigger so
 * menus are never clipped by independently scrollable split-pane containers.
 */
function computeFloatingMenuStyle(
  triggerEl: HTMLElement,
  kind: FloatingMenuKind,
): Readonly<CSSProperties> {
  const rect = triggerEl.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) {
    return { top: 0, left: 0 };
  }
  const menuWidth = kind === 'local' ? LOCAL_POPOVER_WIDTH_PX : FILE_POPOVER_WIDTH_PX;
  const estimatedHeight =
    kind === 'local' ? LOCAL_POPOVER_EST_HEIGHT_PX : FILE_POPOVER_EST_HEIGHT_PX;
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 800;
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const spaceBelow = viewportHeight - rect.bottom;
  const openUpward = spaceBelow < estimatedHeight && rect.top > spaceBelow;
  const left = Math.max(
    POPOVER_VIEWPORT_MARGIN_PX,
    Math.min(rect.right - menuWidth, viewportWidth - menuWidth - POPOVER_VIEWPORT_MARGIN_PX),
  );
  if (openUpward) {
    const bottom = Math.max(
      POPOVER_VIEWPORT_MARGIN_PX,
      viewportHeight - rect.top + POPOVER_TRIGGER_GAP_PX,
    );
    return { bottom, left };
  }
  const top = Math.min(
    viewportHeight - POPOVER_VIEWPORT_MARGIN_PX,
    rect.bottom + POPOVER_TRIGGER_GAP_PX,
  );
  return { top, left };
}

function sortByTitle(layers: readonly PromptLayerDef[]): readonly PromptLayerDef[] {
  return [...layers].sort((a, b) => compareUtf16(a.title, b.title));
}

function groupByFolder(layers: readonly PromptLayerDef[]): {
  readonly filesByFolder: ReadonlyMap<string, readonly PromptLayerDef[]>;
  readonly rootFiles: readonly PromptLayerDef[];
} {
  const grouped = new Map<string, PromptLayerDef[]>();
  const roots: PromptLayerDef[] = [];
  for (const layer of layers) {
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
    sortedMap.set(folderPath, sortByTitle(items));
  }
  return {
    filesByFolder: sortedMap,
    rootFiles: sortByTitle(roots),
  };
}

interface ExplorerLocalChildRowProps {
  readonly projectId: LayerId;
  readonly layer: PromptLayerDef;
  readonly isActiveLocal: boolean;
  readonly menuStyle: Readonly<CSSProperties> | undefined;
  readonly busy: boolean;
  readonly onOpenProjectLocalLayer: (projectId: LayerId, localLayerId: LayerId) => void;
  readonly onToggleMenu: (layerId: LayerId, triggerEl: HTMLElement, kind: FloatingMenuKind) => void;
  readonly onCloseMenu: () => void;
  readonly onPublishLocalToLibrary: (layerId: LayerId) => Promise<void>;
  readonly onSaveLocalAsModule?: (projectId: LayerId, layer: PromptLayerDef) => void;
  readonly onExportLayer: (layerId: LayerId, format: ExportBundleFormat) => Promise<void>;
  readonly onDeleteLayer: (layer: PromptLayerDef) => Promise<void>;
  readonly onReferenceInAiChat?: (mention: string) => void;
}

function ExplorerLocalChildRow({
  projectId,
  layer,
  isActiveLocal,
  menuStyle,
  busy,
  onOpenProjectLocalLayer,
  onToggleMenu,
  onCloseMenu,
  onPublishLocalToLibrary,
  onSaveLocalAsModule,
  onExportLayer,
  onDeleteLayer,
  onReferenceInAiChat,
}: ExplorerLocalChildRowProps) {
  const { l10n } = useLocalization();
  const menuOpen = menuStyle !== undefined;
  const localMention = formatLayerMention(layer.id);
  const displayTitle =
    layer.title.trim().length > 0
      ? layer.title
      : formatFluentMessage(l10n, 'lanes-studio-untitled-layer');

  return (
    <li
      data-explorer-file-row={layer.id}
      data-explorer-file-ownership="local"
      data-explorer-owner-project={projectId}
      className="relative"
    >
      <div
        className={cn(
          'group relative flex min-h-[26px] items-center gap-0.5 rounded-md pr-0.5 text-[11px] transition-colors',
          isActiveLocal
            ? 'bg-accent-primary/15 font-medium text-fg-primary ring-1 ring-inset ring-accent-primary/35'
            : 'text-fg-secondary hover:bg-surface-elevated/80 hover:text-fg-primary',
        )}
      >
        {isActiveLocal && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-0.5 top-1.5 bottom-1.5 w-0.5 rounded-full bg-accent-primary"
          />
        )}

        <button
          type="button"
          data-explorer-file={layer.id}
          data-explorer-file-kind="vlayer"
          data-explorer-local-file={layer.id}
          aria-current={isActiveLocal ? 'true' : undefined}
          title={displayTitle}
          onClick={() => onOpenProjectLocalLayer(projectId, layer.id)}
          className="flex min-w-0 flex-1 items-center gap-1.5 px-2 py-1 text-left cursor-pointer"
        >
          <FileCode2
            className={cn(
              'h-3 w-3 shrink-0',
              isActiveLocal ? 'text-accent-primary' : 'text-fg-muted',
            )}
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 truncate">{displayTitle}</span>
        </button>

        {onReferenceInAiChat !== undefined && (
          <AiReferenceButton
            mention={localMention}
            onReference={onReferenceInAiChat}
            className="h-5 w-5 opacity-45 hover:bg-surface-canvas group-hover:opacity-100 focus-visible:opacity-100"
          />
        )}

        <div data-explorer-popover-root="true" className="relative shrink-0">
          <button
            type="button"
            data-explorer-file-menu={layer.id}
            aria-expanded={menuOpen}
            aria-label={formatFluentAttribute(l10n, 'lanes-explorer-file-menu-aria', 'aria-label', {
              title: displayTitle,
            })}
            title={formatFluentAttribute(l10n, 'lanes-explorer-file-menu-aria', 'title', {
              title: displayTitle,
            })}
            onClick={(event) => {
              event.stopPropagation();
              onToggleMenu(layer.id, event.currentTarget, 'local');
            }}
            className={cn(
              'flex h-5 w-5 items-center justify-center rounded text-fg-muted transition-opacity hover:bg-surface-canvas hover:text-fg-primary cursor-pointer',
              menuOpen
                ? 'bg-surface-canvas text-fg-primary opacity-100'
                : 'opacity-45 group-hover:opacity-100 focus-visible:opacity-100',
            )}
          >
            <MoreHorizontal className="h-3 w-3" aria-hidden="true" />
          </button>

          {menuOpen && (
            <div
              role="menu"
              data-explorer-file-popover={layer.id}
              style={menuStyle}
              className="fixed z-50 w-44 rounded-lg border border-border-strong bg-surface-panel p-1 text-xs shadow-lg"
            >
              {onReferenceInAiChat !== undefined && (
                <button
                  type="button"
                  role="menuitem"
                  data-file-action-reference-ai={layer.id}
                  onClick={() => {
                    onCloseMenu();
                    onReferenceInAiChat(localMention);
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-elevated cursor-pointer"
                >
                  <AtSign className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
                  <span className="truncate">
                    {formatFluentMessage(l10n, 'common-action-reference-in-ai')}
                  </span>
                </button>
              )}

              {onSaveLocalAsModule !== undefined && (
                <button
                  type="button"
                  role="menuitem"
                  data-file-action-save-local-module={layer.id}
                  onClick={() => {
                    onCloseMenu();
                    onSaveLocalAsModule(projectId, layer);
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-elevated cursor-pointer"
                >
                  <PackagePlus
                    className="h-3.5 w-3.5 shrink-0 text-accent-primary"
                    aria-hidden="true"
                  />
                  <span className="truncate">
                    {formatFluentMessage(l10n, 'lanes-explorer-action-save-local-module')}
                  </span>
                </button>
              )}

              <button
                type="button"
                role="menuitem"
                data-file-action-publish-local={layer.id}
                onClick={() => {
                  onCloseMenu();
                  void onPublishLocalToLibrary(layer.id);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-elevated cursor-pointer"
              >
                <Share2 className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
                <span className="truncate">
                  {formatFluentMessage(l10n, 'lanes-local-publish-to-library-btn')}
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-file-action-export={layer.id}
                data-export-format="vlayer"
                onClick={() => {
                  onCloseMenu();
                  void onExportLayer(layer.id, 'vlayer');
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-elevated cursor-pointer"
              >
                <Download className="h-3.5 w-3.5 shrink-0 text-fg-secondary" aria-hidden="true" />
                <span className="truncate">
                  {formatFluentMessage(l10n, 'lanes-explorer-action-export-vlayer')}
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

interface ExplorerFileRowProps {
  readonly section: ExplorerSectionKind;
  readonly layer: PromptLayerDef;
  readonly localChildren: readonly PromptLayerDef[];
  readonly isFiltering: boolean;
  readonly collapsedPaths: ReadonlySet<string>;
  readonly activeRootId: LayerId | undefined;
  readonly activeProjectRoot: boolean;
  readonly focus: StudioStackFocus;
  readonly canAddAsBase: boolean;
  readonly openFileMenu: FloatingMenuState | null;
  readonly deletingLayerId: LayerId | null;
  readonly isDragging: boolean;
  readonly onToggleCollapse: (key: string) => void;
  readonly onOpenLayer: (layerId: LayerId) => void;
  readonly onOpenProjectLocalLayer: (projectId: LayerId, localLayerId: LayerId) => void;
  readonly onToggleMenu: (layerId: LayerId, triggerEl: HTMLElement, kind: FloatingMenuKind) => void;
  readonly onCloseMenu: () => void;
  readonly onCreateLocalLayerForProject: (projectId: LayerId) => Promise<void>;
  readonly onAddBaseLayer: (layerId: LayerId) => void;
  readonly onForkIntoCurrentProject: (layerId: LayerId) => Promise<void>;
  readonly onPublishLocalToLibrary: (layerId: LayerId) => Promise<void>;
  readonly onSaveLayerAsModule?: (layer: PromptLayerDef) => void;
  readonly onSaveLocalAsModule?: (projectId: LayerId, layer: PromptLayerDef) => void;
  readonly onRequestMove: (layer: PromptLayerDef) => void;
  readonly onExportLayer: (layerId: LayerId, format: ExportBundleFormat) => Promise<void>;
  readonly onDeleteLayer: (layer: PromptLayerDef) => Promise<void>;
  readonly onLayerDragStart: (layerId: LayerId, section: ExplorerSectionKind) => void;
  readonly onLayerDragEnd: () => void;
  readonly onReferenceInAiChat?: (mention: string) => void;
}

function ExplorerFileRow({
  section,
  layer,
  localChildren,
  isFiltering,
  collapsedPaths,
  activeRootId,
  activeProjectRoot,
  focus,
  canAddAsBase,
  openFileMenu,
  deletingLayerId,
  isDragging,
  onToggleCollapse,
  onOpenLayer,
  onOpenProjectLocalLayer,
  onToggleMenu,
  onCloseMenu,
  onCreateLocalLayerForProject,
  onAddBaseLayer,
  onForkIntoCurrentProject,
  onPublishLocalToLibrary,
  onSaveLayerAsModule,
  onSaveLocalAsModule,
  onRequestMove,
  onExportLayer,
  onDeleteLayer,
  onLayerDragStart,
  onLayerDragEnd,
  onReferenceInAiChat,
}: ExplorerFileRowProps) {
  const { l10n } = useLocalization();
  const kind = resolveLayerKind(layer);
  const isProject = section === 'projects';
  const rowMention = isTopLevelProject(layer)
    ? formatProjectMention(layer.id)
    : formatLayerMention(layer.id);
  const displayTitle =
    layer.title.trim().length > 0
      ? layer.title
      : formatFluentMessage(
          l10n,
          isProject ? 'lanes-studio-default-project-title' : 'lanes-studio-default-library-title',
        );
  const isRootActive = activeRootId === layer.id;
  const isDirectlyFocused = isRootActive && focus.kind !== 'local-layer';
  const menuStyle = openFileMenu?.layerId === layer.id ? openFileMenu.style : undefined;
  const menuOpen = menuStyle !== undefined;
  const busy = deletingLayerId === layer.id;
  const hasLocalChildren = isProject && localChildren.length > 0;
  const childrenCollapseKey = `project-children:${layer.id}`;
  const childrenExpanded = isFiltering || !collapsedPaths.has(childrenCollapseKey);

  return (
    <li
      data-explorer-file-row={layer.id}
      data-explorer-file-ownership={isProject ? 'project' : 'library'}
      className="relative"
    >
      <section
        aria-label={displayTitle}
        draggable={true}
        onDragStart={(event) => {
          const transfer: DataTransfer | null | undefined = event.dataTransfer;
          if (transfer !== null && transfer !== undefined) {
            transfer.effectAllowed = 'move';
            transfer.setData(EXPLORER_LAYER_DRAG_MIME, layer.id);
          }
          onLayerDragStart(layer.id, section);
        }}
        onDragEnd={() => {
          onLayerDragEnd();
        }}
        className={cn(
          'group relative flex min-h-[28px] items-center gap-0.5 rounded-md pr-0.5 text-xs transition-colors',
          isDirectlyFocused
            ? 'bg-accent-primary/15 font-medium text-fg-primary ring-1 ring-inset ring-accent-primary/35'
            : isRootActive
              ? 'bg-surface-elevated/90 font-medium text-fg-primary'
              : 'text-fg-secondary hover:bg-surface-elevated/80 hover:text-fg-primary',
          isDragging && 'opacity-50',
        )}
      >
        {isDirectlyFocused && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-0.5 top-1.5 bottom-1.5 w-0.5 rounded-full bg-accent-primary"
          />
        )}

        {hasLocalChildren && (
          <button
            type="button"
            data-explorer-project-toggle={layer.id}
            aria-expanded={childrenExpanded}
            aria-label={formatFluentAttribute(
              l10n,
              'lanes-explorer-project-children-toggle-aria',
              'aria-label',
              { title: displayTitle },
            )}
            onClick={(event) => {
              event.stopPropagation();
              onToggleCollapse(childrenCollapseKey);
            }}
            className="ml-1 flex h-5 w-4 shrink-0 items-center justify-center rounded text-fg-muted hover:text-fg-primary cursor-pointer"
          >
            {childrenExpanded ? (
              <ChevronDown className="h-3 w-3" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3 w-3" aria-hidden="true" />
            )}
          </button>
        )}

        <button
          type="button"
          data-explorer-file={layer.id}
          data-explorer-file-kind={kind}
          aria-current={isDirectlyFocused ? 'true' : undefined}
          title={displayTitle}
          onClick={() => onOpenLayer(layer.id)}
          className={cn(
            'flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left cursor-pointer',
            hasLocalChildren ? 'pr-1 pl-0.5' : 'px-2',
          )}
        >
          {isProject ? (
            <Play
              className={cn(
                'h-3 w-3 shrink-0',
                isDirectlyFocused ? 'text-accent-primary' : 'text-status-success',
              )}
              aria-hidden="true"
            />
          ) : (
            <Package
              className={cn(
                'h-3 w-3 shrink-0 transition-colors',
                isDirectlyFocused
                  ? 'text-accent-primary'
                  : 'text-fg-muted group-hover:text-accent-primary',
              )}
              aria-hidden="true"
            />
          )}
          <span className="min-w-0 flex-1 truncate">{displayTitle}</span>
          {hasLocalChildren && (
            <span className="shrink-0 rounded-full bg-surface-canvas/85 px-1.5 font-mono text-[10px] leading-4 text-fg-muted ring-1 ring-inset ring-border-subtle">
              {localChildren.length}
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
          {onReferenceInAiChat !== undefined && (
            <AiReferenceButton
              mention={rowMention}
              onReference={onReferenceInAiChat}
              className="h-5 w-5 opacity-45 hover:bg-surface-canvas group-hover:opacity-100 focus-visible:opacity-100"
            />
          )}

          {isProject && (
            <button
              type="button"
              data-quick-new-local={layer.id}
              aria-label={formatFluentAttribute(
                l10n,
                'lanes-explorer-quick-new-local-aria',
                'aria-label',
                { title: displayTitle },
              )}
              title={formatFluentAttribute(l10n, 'lanes-explorer-quick-new-local-aria', 'title', {
                title: displayTitle,
              })}
              onClick={(event) => {
                event.stopPropagation();
                void onCreateLocalLayerForProject(layer.id);
              }}
              className="flex h-5 w-5 items-center justify-center rounded text-fg-muted opacity-0 transition-opacity hover:bg-surface-canvas hover:text-accent-primary group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
            </button>
          )}

          {!isProject && canAddAsBase && (
            <button
              type="button"
              data-quick-add-base={layer.id}
              aria-label={formatFluentAttribute(
                l10n,
                'lanes-explorer-quick-add-base-aria',
                'aria-label',
                { title: displayTitle },
              )}
              title={formatFluentAttribute(l10n, 'lanes-explorer-quick-add-base-aria', 'title', {
                title: displayTitle,
              })}
              onClick={(event) => {
                event.stopPropagation();
                onAddBaseLayer(layer.id);
              }}
              className="flex h-5 w-5 items-center justify-center rounded text-fg-muted opacity-0 transition-opacity hover:bg-surface-canvas hover:text-accent-primary group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
            </button>
          )}

          <div data-explorer-popover-root="true" className="relative shrink-0">
            <button
              type="button"
              data-explorer-file-menu={layer.id}
              aria-expanded={menuOpen}
              aria-label={formatFluentAttribute(
                l10n,
                'lanes-explorer-file-menu-aria',
                'aria-label',
                { title: displayTitle },
              )}
              title={formatFluentAttribute(l10n, 'lanes-explorer-file-menu-aria', 'title', {
                title: displayTitle,
              })}
              onClick={(event) => {
                event.stopPropagation();
                onToggleMenu(layer.id, event.currentTarget, 'root');
              }}
              className={cn(
                'flex h-5 w-5 items-center justify-center rounded text-fg-muted transition-opacity hover:bg-surface-canvas hover:text-fg-primary cursor-pointer',
                menuOpen
                  ? 'bg-surface-canvas text-fg-primary opacity-100'
                  : 'opacity-45 group-hover:opacity-100 focus-visible:opacity-100',
              )}
            >
              <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            {menuOpen && (
              <div
                role="menu"
                data-explorer-file-popover={layer.id}
                style={menuStyle}
                className="fixed z-50 w-48 rounded-lg border border-border-strong bg-surface-panel p-1 text-xs shadow-lg"
              >
                {onReferenceInAiChat !== undefined && (
                  <button
                    type="button"
                    role="menuitem"
                    data-file-action-reference-ai={layer.id}
                    onClick={() => {
                      onCloseMenu();
                      onReferenceInAiChat(rowMention);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-elevated cursor-pointer"
                  >
                    <AtSign
                      className="h-3.5 w-3.5 shrink-0 text-accent-primary"
                      aria-hidden="true"
                    />
                    <span className="truncate">
                      {formatFluentMessage(l10n, 'common-action-reference-in-ai')}
                    </span>
                  </button>
                )}

                {isProject && (
                  <button
                    type="button"
                    role="menuitem"
                    data-file-action-new-local={layer.id}
                    onClick={() => {
                      onCloseMenu();
                      void onCreateLocalLayerForProject(layer.id);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-elevated cursor-pointer"
                  >
                    <FilePlus2
                      className="h-3.5 w-3.5 shrink-0 text-accent-primary"
                      aria-hidden="true"
                    />
                    <span className="truncate">
                      {formatFluentMessage(l10n, 'lanes-explorer-action-new-local')}
                    </span>
                  </button>
                )}

                {isProject && onSaveLayerAsModule !== undefined && (
                  <button
                    type="button"
                    role="menuitem"
                    data-file-action-save-as-module={layer.id}
                    onClick={() => {
                      onCloseMenu();
                      onSaveLayerAsModule(layer);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-elevated cursor-pointer"
                  >
                    <PackagePlus
                      className="h-3.5 w-3.5 shrink-0 text-accent-primary"
                      aria-hidden="true"
                    />
                    <span className="truncate">
                      {formatFluentMessage(l10n, 'lanes-explorer-action-save-as-module')}
                    </span>
                  </button>
                )}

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
                    {formatFluentMessage(
                      l10n,
                      isProject
                        ? 'lanes-explorer-action-add-project-base'
                        : 'lanes-explorer-action-add-base',
                    )}
                  </span>
                </button>

                {!isProject && (
                  <button
                    type="button"
                    role="menuitem"
                    data-file-action-fork-local={layer.id}
                    disabled={!activeProjectRoot}
                    onClick={() => {
                      onCloseMenu();
                      void onForkIntoCurrentProject(layer.id);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-fg-primary transition-colors hover:bg-surface-elevated disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                  >
                    <CopyPlus
                      className="h-3.5 w-3.5 shrink-0 text-accent-primary"
                      aria-hidden="true"
                    />
                    <span className="truncate">
                      {formatFluentMessage(l10n, 'lanes-explorer-action-fork-local')}
                    </span>
                  </button>
                )}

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
                      isProject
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
                  <ImageIcon
                    className="h-3.5 w-3.5 shrink-0 text-fg-secondary"
                    aria-hidden="true"
                  />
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
                    {formatFluentMessage(
                      l10n,
                      isProject
                        ? 'lanes-explorer-action-delete-project'
                        : 'lanes-explorer-action-delete-module',
                    )}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Nested Project-Local Layers directly beneath their owning Project */}
      {hasLocalChildren && childrenExpanded && (
        <ul
          data-explorer-project-children={layer.id}
          className="ml-3.5 mt-0.5 space-y-0.5 border-l border-border-subtle pl-1.5"
        >
          {localChildren.map((localLayer) => (
            <ExplorerLocalChildRow
              key={localLayer.id}
              projectId={layer.id}
              layer={localLayer}
              isActiveLocal={
                isRootActive && focus.kind === 'local-layer' && focus.layerId === localLayer.id
              }
              menuStyle={openFileMenu?.layerId === localLayer.id ? openFileMenu.style : undefined}
              busy={deletingLayerId === localLayer.id}
              onOpenProjectLocalLayer={onOpenProjectLocalLayer}
              onToggleMenu={onToggleMenu}
              onCloseMenu={onCloseMenu}
              onPublishLocalToLibrary={onPublishLocalToLibrary}
              {...(onSaveLocalAsModule !== undefined ? { onSaveLocalAsModule } : {})}
              onExportLayer={onExportLayer}
              onDeleteLayer={onDeleteLayer}
              {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

interface ExplorerFolderBranchProps {
  readonly section: ExplorerSectionKind;
  readonly node: FolderTreeNode;
  readonly filesByFolder: ReadonlyMap<string, readonly PromptLayerDef[]>;
  readonly localChildrenByProject: ReadonlyMap<LayerId, readonly PromptLayerDef[]>;
  readonly isFiltering: boolean;
  readonly selectedFolder: string | undefined;
  readonly collapsedPaths: ReadonlySet<string>;
  readonly activeRootId: LayerId | undefined;
  readonly activeProjectRoot: boolean;
  readonly focus: StudioStackFocus;
  readonly openFileMenu: FloatingMenuState | null;
  readonly deletingLayerId: LayerId | null;
  readonly creatingItem: boolean;
  readonly draggingLayer: DraggingExplorerLayer | null;
  readonly canAddBaseCheck: (layerId: LayerId) => boolean;
  readonly onToggleCollapse: (key: string) => void;
  readonly onSelectFolder: (path: string) => void;
  readonly onQuickCreateInFolder: (folderPath: string) => Promise<void>;
  readonly onRequestNewSubfolder: (folderPath: string) => void;
  readonly onRenameFolder: (node: FolderTreeNode) => void;
  readonly onDeleteEmptyFolder: (folderPath: string) => void;
  readonly onDropLayerIntoFolder: (rawLayerId: string, targetFolder: string) => Promise<void>;
  readonly onLayerDragStart: (layerId: LayerId, section: ExplorerSectionKind) => void;
  readonly onLayerDragEnd: () => void;
  readonly onOpenLayer: (layerId: LayerId) => void;
  readonly onOpenProjectLocalLayer: (projectId: LayerId, localLayerId: LayerId) => void;
  readonly onToggleFileMenu: (
    layerId: LayerId,
    triggerEl: HTMLElement,
    kind: FloatingMenuKind,
  ) => void;
  readonly onCloseFileMenu: () => void;
  readonly onCreateLocalLayerForProject: (projectId: LayerId) => Promise<void>;
  readonly onAddBaseLayer: (layerId: LayerId) => void;
  readonly onForkIntoCurrentProject: (layerId: LayerId) => Promise<void>;
  readonly onPublishLocalToLibrary: (layerId: LayerId) => Promise<void>;
  readonly onSaveLayerAsModule?: (layer: PromptLayerDef) => void;
  readonly onSaveLocalAsModule?: (projectId: LayerId, layer: PromptLayerDef) => void;
  readonly onRequestMoveLayer: (layer: PromptLayerDef) => void;
  readonly onExportLayer: (layerId: LayerId, format: ExportBundleFormat) => Promise<void>;
  readonly onDeleteLayer: (layer: PromptLayerDef) => Promise<void>;
  readonly onReferenceInAiChat?: (mention: string) => void;
}

function ExplorerFolderBranch({
  section,
  node,
  filesByFolder,
  localChildrenByProject,
  isFiltering,
  selectedFolder,
  collapsedPaths,
  activeRootId,
  activeProjectRoot,
  focus,
  openFileMenu,
  deletingLayerId,
  creatingItem,
  draggingLayer,
  canAddBaseCheck,
  onToggleCollapse,
  onSelectFolder,
  onQuickCreateInFolder,
  onRequestNewSubfolder,
  onRenameFolder,
  onDeleteEmptyFolder,
  onDropLayerIntoFolder,
  onLayerDragStart,
  onLayerDragEnd,
  onOpenLayer,
  onOpenProjectLocalLayer,
  onToggleFileMenu,
  onCloseFileMenu,
  onCreateLocalLayerForProject,
  onAddBaseLayer,
  onForkIntoCurrentProject,
  onPublishLocalToLibrary,
  onSaveLayerAsModule,
  onSaveLocalAsModule,
  onRequestMoveLayer,
  onExportLayer,
  onDeleteLayer,
  onReferenceInAiChat,
}: ExplorerFolderBranchProps) {
  const { l10n } = useLocalization();
  const [isDropTarget, setIsDropTarget] = useState(false);
  const collapseKey = `${section}:${node.path}`;
  const isCollapsed = collapsedPaths.has(collapseKey);
  const isSelected = selectedFolder === node.path;
  const directFiles = filesByFolder.get(node.path) ?? [];
  const hasEntries = node.children.length > 0 || directFiles.length > 0;
  const isEmptyLeafFolder = node.totalCount === 0 && node.children.length === 0;
  const isProjectsSection = section === 'projects';

  const isAcceptingLayerDrag = (event: DragEvent<HTMLElement>): boolean => {
    if (draggingLayer !== null) {
      return draggingLayer.section === section;
    }
    return hasExplorerLayerDragMime(event);
  };

  return (
    <li>
      <section
        aria-label={node.path}
        data-explorer-folder-row={node.path}
        data-folder-drop-active={isDropTarget ? 'true' : undefined}
        onDragOver={(event) => {
          if (!isAcceptingLayerDrag(event)) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          const transfer: DataTransfer | null | undefined = event.dataTransfer;
          if (transfer !== null && transfer !== undefined) {
            transfer.dropEffect = 'move';
          }
          setIsDropTarget(true);
        }}
        onDragLeave={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
            return;
          }
          setIsDropTarget(false);
        }}
        onDrop={(event) => {
          if (!isAcceptingLayerDrag(event)) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          setIsDropTarget(false);
          const transfer: DataTransfer | null | undefined = event.dataTransfer;
          const rawFromTransfer =
            transfer !== null && transfer !== undefined
              ? transfer.getData(EXPLORER_LAYER_DRAG_MIME)
              : '';
          const draggedId = rawFromTransfer.length > 0 ? rawFromTransfer : draggingLayer?.layerId;
          onLayerDragEnd();
          if (draggedId !== undefined && draggedId.length > 0) {
            void onDropLayerIntoFolder(draggedId, node.path);
          }
        }}
        className={cn(
          'group flex min-h-[28px] items-center gap-0.5 rounded-md pr-0.5 text-xs transition-colors',
          isDropTarget
            ? 'bg-accent-primary/15 font-medium text-fg-primary ring-2 ring-inset ring-accent-primary'
            : isSelected
              ? 'bg-accent-primary/10 font-medium text-fg-primary ring-1 ring-inset ring-accent-primary/25'
              : 'text-fg-secondary hover:bg-surface-elevated/80 hover:text-fg-primary',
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
            { name: node.name },
          )}
          onClick={() => onToggleCollapse(collapseKey)}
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
          title={node.path}
          onClick={() => onSelectFolder(node.path)}
          className="flex min-w-0 flex-1 items-center gap-1.5 py-1 pr-1 text-left cursor-pointer"
        >
          {!isCollapsed && hasEntries ? (
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
          ) : (
            <Folder className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
          )}
          <span className="min-w-0 flex-1 truncate">{node.name}</span>
          <span className="shrink-0 rounded-full bg-surface-canvas/85 px-1.5 font-mono text-[10px] leading-4 text-fg-muted ring-1 ring-inset ring-border-subtle">
            {node.totalCount}
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            data-folder-quick-create={node.path}
            disabled={creatingItem}
            aria-label={formatFluentAttribute(
              l10n,
              isProjectsSection
                ? 'lanes-explorer-folder-quick-create-project-aria'
                : 'lanes-explorer-folder-quick-create-module-aria',
              'aria-label',
              { folder: node.path },
            )}
            title={formatFluentAttribute(
              l10n,
              isProjectsSection
                ? 'lanes-explorer-folder-quick-create-project-aria'
                : 'lanes-explorer-folder-quick-create-module-aria',
              'title',
              { folder: node.path },
            )}
            onClick={(event) => {
              event.stopPropagation();
              void onQuickCreateInFolder(node.path);
            }}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-fg-muted opacity-0 transition-opacity hover:bg-surface-canvas hover:text-accent-primary disabled:opacity-40 group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
          </button>

          <button
            type="button"
            data-folder-new-subfolder={node.path}
            aria-label={formatFluentAttribute(
              l10n,
              'lanes-explorer-folder-new-subfolder-aria',
              'aria-label',
              { folder: node.path },
            )}
            title={formatFluentAttribute(
              l10n,
              'lanes-explorer-folder-new-subfolder-aria',
              'title',
              { folder: node.path },
            )}
            onClick={(event) => {
              event.stopPropagation();
              onRequestNewSubfolder(node.path);
            }}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-fg-muted opacity-0 transition-opacity hover:bg-surface-canvas hover:text-fg-primary group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
          >
            <FolderPlus className="h-3 w-3" aria-hidden="true" />
          </button>

          <button
            type="button"
            data-rename-folder-btn={node.path}
            aria-label={formatFluentAttribute(
              l10n,
              'lanes-explorer-rename-folder-aria',
              'aria-label',
              { folder: node.path },
            )}
            title={formatFluentAttribute(l10n, 'lanes-explorer-rename-folder-aria', 'title', {
              folder: node.path,
            })}
            onClick={(event) => {
              event.stopPropagation();
              onRenameFolder(node);
            }}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-fg-muted opacity-0 transition-opacity hover:bg-surface-canvas hover:text-fg-primary group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
          >
            <FolderPen className="h-3 w-3" aria-hidden="true" />
          </button>

          {isEmptyLeafFolder && (
            <button
              type="button"
              data-delete-empty-folder={node.path}
              aria-label={formatFluentAttribute(
                l10n,
                'lanes-explorer-delete-empty-folder-aria',
                'aria-label',
                { folder: node.path },
              )}
              title={formatFluentAttribute(
                l10n,
                'lanes-explorer-delete-empty-folder-aria',
                'title',
                { folder: node.path },
              )}
              onClick={(event) => {
                event.stopPropagation();
                onDeleteEmptyFolder(node.path);
              }}
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-fg-muted opacity-0 transition-opacity hover:bg-status-danger/10 hover:text-status-danger group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </section>

      {!isCollapsed && hasEntries && (
        <ul className="ml-2.5 mt-0.5 space-y-0.5 border-l border-border-subtle/70 pl-1.5">
          {node.children.map((child) => (
            <ExplorerFolderBranch
              key={child.path}
              section={section}
              node={child}
              filesByFolder={filesByFolder}
              localChildrenByProject={localChildrenByProject}
              isFiltering={isFiltering}
              selectedFolder={selectedFolder}
              collapsedPaths={collapsedPaths}
              activeRootId={activeRootId}
              activeProjectRoot={activeProjectRoot}
              focus={focus}
              openFileMenu={openFileMenu}
              deletingLayerId={deletingLayerId}
              creatingItem={creatingItem}
              draggingLayer={draggingLayer}
              canAddBaseCheck={canAddBaseCheck}
              onToggleCollapse={onToggleCollapse}
              onSelectFolder={onSelectFolder}
              onQuickCreateInFolder={onQuickCreateInFolder}
              onRequestNewSubfolder={onRequestNewSubfolder}
              onRenameFolder={onRenameFolder}
              onDeleteEmptyFolder={onDeleteEmptyFolder}
              onDropLayerIntoFolder={onDropLayerIntoFolder}
              onLayerDragStart={onLayerDragStart}
              onLayerDragEnd={onLayerDragEnd}
              onOpenLayer={onOpenLayer}
              onOpenProjectLocalLayer={onOpenProjectLocalLayer}
              onToggleFileMenu={onToggleFileMenu}
              onCloseFileMenu={onCloseFileMenu}
              onCreateLocalLayerForProject={onCreateLocalLayerForProject}
              onAddBaseLayer={onAddBaseLayer}
              onForkIntoCurrentProject={onForkIntoCurrentProject}
              onPublishLocalToLibrary={onPublishLocalToLibrary}
              {...(onSaveLayerAsModule !== undefined ? { onSaveLayerAsModule } : {})}
              {...(onSaveLocalAsModule !== undefined ? { onSaveLocalAsModule } : {})}
              onRequestMoveLayer={onRequestMoveLayer}
              onExportLayer={onExportLayer}
              onDeleteLayer={onDeleteLayer}
              {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
            />
          ))}

          {directFiles.map((layer) => (
            <ExplorerFileRow
              key={layer.id}
              section={section}
              layer={layer}
              localChildren={localChildrenByProject.get(layer.id) ?? []}
              isFiltering={isFiltering}
              collapsedPaths={collapsedPaths}
              activeRootId={activeRootId}
              activeProjectRoot={activeProjectRoot}
              focus={focus}
              canAddAsBase={canAddBaseCheck(layer.id)}
              openFileMenu={openFileMenu}
              deletingLayerId={deletingLayerId}
              isDragging={draggingLayer?.layerId === layer.id}
              onToggleCollapse={onToggleCollapse}
              onOpenLayer={onOpenLayer}
              onOpenProjectLocalLayer={onOpenProjectLocalLayer}
              onToggleMenu={onToggleFileMenu}
              onCloseMenu={onCloseFileMenu}
              onCreateLocalLayerForProject={onCreateLocalLayerForProject}
              onAddBaseLayer={onAddBaseLayer}
              onForkIntoCurrentProject={onForkIntoCurrentProject}
              onPublishLocalToLibrary={onPublishLocalToLibrary}
              {...(onSaveLayerAsModule !== undefined ? { onSaveLayerAsModule } : {})}
              {...(onSaveLocalAsModule !== undefined ? { onSaveLocalAsModule } : {})}
              onRequestMove={onRequestMoveLayer}
              onExportLayer={onExportLayer}
              onDeleteLayer={onDeleteLayer}
              onLayerDragStart={onLayerDragStart}
              onLayerDragEnd={onLayerDragEnd}
              {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * Left Panel 1: 2-Tab Project-Centric IDE Resource Explorer.
 * - Tab 1 (`我的项目`): top-level playable Projects (`isTopLevelProject`) grouped by folder,
 *   with each project's owned Project-Local Layers (`ownerProjectId === project.id`) nested underneath.
 * - Tab 2 (`模块库`): reusable Shared Library modules (`isSharedLibraryLayer`) grouped by folder,
 *   completely clean of project-internal local files.
 */
export function StudioExplorerPane({
  catalog,
  activeWork,
  focus,
  baseEntryIds,
  pendingCodeTrust,
  loadingCatalog,
  creatingItem = false,
  deletingLayerId,
  rpc,
  importStore,
  customFoldersBySection: controlledCustomFolders,
  onCustomFoldersChange,
  onCreateProject,
  onCreateLibraryLayer,
  onCreateLocalLayerForProject,
  onOpenLayer,
  onOpenProjectLocalLayer,
  onAddBaseLayer,
  onForkIntoCurrentProject,
  onPublishLocalToLibrary,
  onSaveLayerAsModule,
  onSaveLocalAsModule,
  onExportLayer,
  onDeleteLayer,
  onLayersMovedFolder,
  onRefreshCatalog,
  mediaAssets,
  allMediaAssets,
  activeProjectId,
  onMediaAssetsChanged,
  onOpenWorkspaceFile,
  onReferenceInAiChat,
  onOpenSettings,
  onStatusNotice,
  onActionError,
}: StudioExplorerPaneProps) {
  const { l10n } = useLocalization();
  const importState = useSyncExternalStore(
    importStore.subscribe,
    importStore.getSnapshot,
    importStore.getSnapshot,
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaFileInputRef = useRef<HTMLInputElement | null>(null);
  const newFolderInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [draggingLayer, setDraggingLayer] = useState<DraggingExplorerLayer | null>(null);
  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const [openFileMenu, setOpenFileMenu] = useState<FloatingMenuState | null>(null);
  const [urlImportOpen, setUrlImportOpen] = useState(false);
  const [imageGenOpen, setImageGenOpen] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const projectMediaAssets = mediaAssets ?? [];
  const workspaceMediaAssets = allMediaAssets ?? projectMediaAssets;
  const userToggledMediaSectionRef = useRef(false);
  const [mediaSectionOpen, setMediaSectionOpen] = useState(() => projectMediaAssets.length > 0);
  const [mediaScope, setMediaScope] = useState<'project' | 'all'>('project');

  const mediaProjectScopeKey = activeProjectId ?? activeWork.draft.id;
  const prevMediaProjectScopeKeyRef = useRef<LayerId>(mediaProjectScopeKey);
  useEffect(() => {
    if (prevMediaProjectScopeKeyRef.current !== mediaProjectScopeKey) {
      prevMediaProjectScopeKeyRef.current = mediaProjectScopeKey;
      setMediaScope('project');
    }
  }, [mediaProjectScopeKey]);

  useEffect(() => {
    if (!userToggledMediaSectionRef.current) {
      setMediaSectionOpen(projectMediaAssets.length > 0);
    }
  }, [projectMediaAssets.length]);

  const [activeTab, setActiveTab] = useState<ExplorerSectionKind>(() =>
    !activeWork.isNew && isSharedLibraryLayer(activeWork.draft) ? 'library' : 'projects',
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFolderBySection, setSelectedFolderBySection] = useState<
    Readonly<Record<ExplorerSectionKind, string | undefined>>
  >({ projects: undefined, library: undefined });
  const selectedFolder = selectedFolderBySection[activeTab];
  const setSelectedFolderForSection = (
    section: ExplorerSectionKind,
    next: string | undefined,
  ): void => {
    setSelectedFolderBySection((prev) => ({
      ...prev,
      [section]: next,
    }));
  };

  const [uncontrolledCustomFolders, setUncontrolledCustomFolders] =
    useState<ExplorerCustomFoldersBySection>(() => {
      const persisted = readPersistedWorkspace();
      return {
        projects: persisted?.customProjectFolders ?? [],
        library: persisted?.customLibraryFolders ?? [],
      };
    });
  const customFoldersBySection = controlledCustomFolders ?? uncontrolledCustomFolders;
  const updateCustomFolders = (
    updater: (prev: ExplorerCustomFoldersBySection) => ExplorerCustomFoldersBySection,
  ): void => {
    const next = updater(customFoldersBySection);
    if (onCustomFoldersChange !== undefined) {
      onCustomFoldersChange(next);
      return;
    }
    setUncontrolledCustomFolders(next);
    const {
      customProjectFolders: _prevProjects,
      customLibraryFolders: _prevLibrary,
      ...restPersisted
    } = readPersistedWorkspace() ?? {};
    writePersistedWorkspace({
      ...restPersisted,
      ...(next.projects.length > 0 ? { customProjectFolders: next.projects } : {}),
      ...(next.library.length > 0 ? { customLibraryFolders: next.library } : {}),
    });
  };
  const [collapsedPaths, setCollapsedPaths] = useState<ReadonlySet<string>>(() => new Set());

  const [creatingFolder, setCreatingFolder] = useState(false);
  const [draftFolderInput, setDraftFolderInput] = useState('');
  const [folderError, setFolderError] = useState<string | null>(null);

  useEffect(() => {
    if (creatingFolder) {
      newFolderInputRef.current?.focus();
    }
  }, [creatingFolder]);

  const [moveTarget, setMoveTarget] = useState<FolderMoveTarget | null>(null);
  const [movingFolder, setMovingFolder] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);

  useEffect(() => {
    if (!importMenuOpen && openFileMenu === null) {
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
      setOpenFileMenu(null);
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setImportMenuOpen(false);
        setOpenFileMenu(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [importMenuOpen, openFileMenu]);

  const catalogById = useMemo(() => {
    const map = new Map<LayerId, PromptLayerDef>();
    for (const layer of catalog) {
      map.set(layer.id, layer);
    }
    return map;
  }, [catalog]);

  // Partition catalog into Projects, Project-Local Children, and Shared Library Modules
  const { allProjects, allLibraryModules, localChildrenByProject } = useMemo(() => {
    const projects: PromptLayerDef[] = [];
    const library: PromptLayerDef[] = [];
    const localsByOwner = new Map<LayerId, PromptLayerDef[]>();

    for (const layer of catalog) {
      if (isProjectLocalLayer(layer)) {
        const ownerId = layer.ownerProjectId;
        if (ownerId !== undefined) {
          const bucket = localsByOwner.get(ownerId);
          if (bucket !== undefined) {
            bucket.push(layer);
          } else {
            localsByOwner.set(ownerId, [layer]);
          }
        }
      } else if (isTopLevelProject(layer)) {
        projects.push(layer);
      } else if (isSharedLibraryLayer(layer)) {
        library.push(layer);
      }
    }

    const sortedLocals = new Map<LayerId, readonly PromptLayerDef[]>();
    for (const [ownerId, children] of localsByOwner.entries()) {
      sortedLocals.set(ownerId, sortByTitle(children));
    }

    return {
      allProjects: projects,
      allLibraryModules: library,
      localChildrenByProject: sortedLocals,
    };
  }, [catalog]);

  const isFiltering = searchQuery.trim().length > 0;

  const filteredProjects = useMemo(() => {
    return allProjects.filter((project) => {
      if (matchesKindAndFolderAndTags(project, { searchQuery })) {
        return true;
      }
      // Keep parent project visible when search matches one of its owned project-local layers
      const children = localChildrenByProject.get(project.id) ?? [];
      return children.some((child) => matchesKindAndFolderAndTags(child, { searchQuery }));
    });
  }, [allProjects, localChildrenByProject, searchQuery]);

  const filteredLibraryModules = useMemo(
    () => allLibraryModules.filter((layer) => matchesKindAndFolderAndTags(layer, { searchQuery })),
    [allLibraryModules, searchQuery],
  );

  const allCustomFolders = useMemo(
    () => [...customFoldersBySection.projects, ...customFoldersBySection.library],
    [customFoldersBySection],
  );

  const allExistingFolders = useMemo(
    () => buildFolderTree([...allProjects, ...allLibraryModules], allCustomFolders).allFolderPaths,
    [allProjects, allLibraryModules, allCustomFolders],
  );

  const projectFolderTree = useMemo(
    () =>
      buildFolderTree(filteredProjects, isFiltering ? undefined : customFoldersBySection.projects),
    [filteredProjects, isFiltering, customFoldersBySection.projects],
  );
  const projectGroups = useMemo(() => groupByFolder(filteredProjects), [filteredProjects]);

  const libraryFolderTree = useMemo(
    () =>
      buildFolderTree(
        filteredLibraryModules,
        isFiltering ? undefined : customFoldersBySection.library,
      ),
    [filteredLibraryModules, isFiltering, customFoldersBySection.library],
  );
  const libraryGroups = useMemo(
    () => groupByFolder(filteredLibraryModules),
    [filteredLibraryModules],
  );

  const activeRootId = !activeWork.isNew ? activeWork.draft.id : undefined;
  const activeProjectRoot = !activeWork.isNew && isTopLevelProject(activeWork.draft);
  const prevActiveRootIdRef = useRef<LayerId | undefined>(activeRootId);

  // Sync active Explorer tab only when switching to a different root layer, never overriding manual tab clicks.
  useEffect(() => {
    if (activeRootId === prevActiveRootIdRef.current) {
      return;
    }
    prevActiveRootIdRef.current = activeRootId;
    if (activeRootId === undefined) {
      return;
    }
    const rootLayer = catalogById.get(activeRootId) ?? activeWork.draft;
    if (isTopLevelProject(rootLayer) || rootLayer.ownerProjectId !== undefined) {
      setActiveTab('projects');
    } else if (isSharedLibraryLayer(rootLayer)) {
      setActiveTab('library');
    }
  }, [activeRootId, catalogById, activeWork.draft]);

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

  const handleToggleCollapse = (key: string): void => {
    setCollapsedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const handleSelectFolder = (path: string): void => {
    setSelectedFolderBySection((prev) => ({
      ...prev,
      [activeTab]: prev[activeTab] === path ? undefined : path,
    }));
  };

  const openNewFolderForm = (prefillPath: string): void => {
    setImportMenuOpen(false);
    setOpenFileMenu(null);
    setFolderError(null);
    setDraftFolderInput(prefillPath);
    setCreatingFolder(true);
  };

  const expandFolderAncestors = (section: ExplorerSectionKind, folderPath: string): void => {
    const segments = folderPath.split('/').filter((seg) => seg.length > 0);
    if (segments.length === 0) {
      return;
    }
    setCollapsedPaths((prev) => {
      let changed = false;
      const next = new Set(prev);
      let prefix = '';
      for (const seg of segments) {
        prefix = prefix.length > 0 ? `${prefix}/${seg}` : seg;
        if (next.delete(`${section}:${prefix}`)) {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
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
      updateCustomFolders((prev) => {
        const list = prev[activeTab];
        if (list.includes(normalized)) {
          return prev;
        }
        return {
          ...prev,
          [activeTab]: [...list, normalized],
        };
      });
      expandFolderAncestors(activeTab, normalized);
      setSelectedFolderForSection(activeTab, normalized);
      setDraftFolderInput('');
      setCreatingFolder(false);
    } catch {
      setFolderError(formatFluentMessage(l10n, 'lanes-editor-invalid-folder'));
    }
  };

  const handleDeleteEmptyFolder = (folderPath: string): void => {
    const childPrefix = `${folderPath}/`;
    updateCustomFolders((prev) => ({
      ...prev,
      [activeTab]: prev[activeTab].filter(
        (existing) => existing !== folderPath && !existing.startsWith(childPrefix),
      ),
    }));
    if (selectedFolder === folderPath || selectedFolder?.startsWith(childPrefix)) {
      setSelectedFolderForSection(activeTab, undefined);
    }
  };

  const handleQuickCreateInFolder = async (folderPath: string): Promise<void> => {
    expandFolderAncestors(activeTab, folderPath);
    setSelectedFolderForSection(activeTab, folderPath);
    if (activeTab === 'projects') {
      await onCreateProject(folderPath);
      return;
    }
    await onCreateLibraryLayer(folderPath);
  };

  const handleDropLayerIntoFolder = async (
    rawLayerId: string,
    targetFolder: string,
  ): Promise<void> => {
    const targetLayer = catalog.find((item) => item.id === rawLayerId);
    if (targetLayer === undefined || targetLayer.ownerProjectId !== undefined) {
      return;
    }
    const currentFolder = tryNormalizeFolderPath(targetLayer.folder);
    if (currentFolder === targetFolder) {
      return;
    }
    const res = await rpc.call('layers/moveFolder', {
      layerIds: [targetLayer.id],
      folder: targetFolder,
    });
    if (!res.ok) {
      onActionError?.(res.error.message);
      return;
    }
    expandFolderAncestors(activeTab, targetFolder);
    onLayersMovedFolder?.([targetLayer.id], targetFolder);
    onStatusNotice(
      formatFluentMessage(l10n, 'lanes-folder-moved-notice', {
        count: res.value.updatedCount,
        folder: targetFolder,
      }),
    );
    onRefreshCatalog();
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
    if (draggingLayer !== null || hasExplorerLayerDragMime(event)) {
      setDraggingLayer(null);
      setDragActive(false);
      return;
    }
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
        const rewriteFolderList = (list: readonly string[]): readonly string[] => {
          const updated: string[] = [];
          for (const existing of list) {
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
        };
        updateCustomFolders((prev) => ({
          projects: rewriteFolderList(prev.projects),
          library: rewriteFolderList(prev.library),
        }));

        if (selectedFolder === target.currentFolder) {
          setSelectedFolderForSection(activeTab, nextFolder.length > 0 ? nextFolder : undefined);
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

  const handleRequestMoveLayer = (layer: PromptLayerDef): void => {
    setMoveError(null);
    const displayTitle =
      layer.title.trim().length > 0
        ? layer.title
        : formatFluentMessage(
            l10n,
            isTopLevelProject(layer)
              ? 'lanes-studio-default-project-title'
              : 'lanes-studio-default-library-title',
          );
    setMoveTarget({
      kind: 'layer',
      layerId: layer.id,
      layerTitle: displayTitle,
      ...(layer.folder !== undefined ? { currentFolder: layer.folder } : {}),
    });
  };

  const handleRequestRenameFolder = (targetNode: FolderTreeNode): void => {
    setMoveError(null);
    setMoveTarget({
      kind: 'rename-folder',
      currentFolder: targetNode.path,
      itemCount: targetNode.totalCount,
    });
  };

  const handleToggleFileMenu = (
    id: LayerId,
    triggerEl: HTMLElement,
    kind: FloatingMenuKind,
  ): void => {
    setImportMenuOpen(false);
    setOpenFileMenu((prev) => {
      if (prev?.layerId === id) {
        return null;
      }
      return {
        layerId: id,
        style: computeFloatingMenuStyle(triggerEl, kind),
      };
    });
  };

  const handleMediaFileInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const selectedFiles = event.target.files !== null ? Array.from(event.target.files) : [];
    event.target.value = '';
    if (selectedFiles.length === 0) {
      return;
    }
    void (async () => {
      setUploadingMedia(true);
      try {
        for (const file of selectedFiles) {
          if (!isSupportedExplorerMediaFile(file)) {
            onActionError?.(formatFluentMessage(l10n, 'lanes-explorer-media-unsupported-file'));
            continue;
          }
          const bytesBase64 = await encodeExplorerFileToBase64(file);
          const rawLabel = file.name.trim();
          const safeLabel = (rawLabel.length > 0 ? rawLabel : 'media-asset').slice(0, 160);
          const cleanMime = file.type.trim();
          const res = await rpc.call('assets/uploadMedia', {
            label: safeLabel,
            ...(cleanMime.length > 0 ? { mimeType: cleanMime } : {}),
            bytesBase64,
            ...(activeProjectId !== undefined ? { projectId: activeProjectId } : {}),
          });
          if (!res.ok) {
            onActionError?.(res.error.message);
            continue;
          }
          setMediaScope('project');
          setMediaSectionOpen(true);
          onMediaAssetsChanged?.();
          onStatusNotice(
            formatFluentMessage(l10n, 'lanes-explorer-media-uploaded', {
              label: res.value.asset.label,
            }),
          );
        }
      } finally {
        setUploadingMedia(false);
      }
    })();
  };

  const hasCrossProjectMedia = workspaceMediaAssets.length > projectMediaAssets.length;
  const displayedMediaAssets =
    mediaScope === 'all' && hasCrossProjectMedia ? workspaceMediaAssets : projectMediaAssets;

  const handlePaneScroll = (): void => {
    if (openFileMenu !== null) {
      setOpenFileMenu(null);
    }
  };

  return (
    <aside
      data-studio-explorer="true"
      aria-label={formatFluentMessage(l10n, 'lanes-explorer-heading')}
      onDragOver={(event) => {
        if (draggingLayer !== null || hasExplorerLayerDragMime(event)) {
          return;
        }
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
        'flex h-full min-h-0 w-64 shrink-0 flex-col overflow-hidden border-r border-border-subtle bg-surface-panel transition-colors',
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

      {/* Top Compact Action Strip: Heading + Refresh + Import menu */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-1.5 border-b border-border-subtle px-2.5">
        <span className="truncate text-xs font-semibold tracking-tight text-fg-primary">
          {formatFluentMessage(l10n, 'lanes-explorer-heading')}
        </span>

        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 gap-1 px-1.5 text-[11px] text-fg-secondary hover:text-fg-primary"
            data-explorer-ai-image-btn="true"
            aria-label={formatFluentAttribute(l10n, 'lanes-explorer-ai-image-btn', 'aria-label')}
            title={formatFluentAttribute(l10n, 'lanes-explorer-ai-image-btn', 'title')}
            onClick={() => {
              setImportMenuOpen(false);
              setOpenFileMenu(null);
              setImageGenOpen(true);
            }}
          >
            <Sparkles className="h-3 w-3 shrink-0 text-accent-primary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-explorer-ai-image-btn')}</span>
          </Button>

          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6 shrink-0 text-fg-secondary hover:text-fg-primary"
            data-explorer-refresh-btn="true"
            disabled={loadingCatalog}
            aria-label={formatFluentMessage(l10n, 'lanes-explorer-refresh')}
            title={formatFluentMessage(l10n, 'lanes-explorer-refresh')}
            onClick={onRefreshCatalog}
          >
            <RefreshCw
              className={cn('h-3.5 w-3.5', loadingCatalog && 'animate-spin')}
              aria-hidden="true"
            />
          </Button>

          <div data-explorer-popover-root="true" className="relative shrink-0">
            <Button
              variant={importMenuOpen ? 'secondary' : 'ghost'}
              size="sm"
              className="h-6 gap-0.5 px-1.5 text-[11px] text-fg-secondary hover:text-fg-primary"
              data-explorer-import-btn="true"
              aria-expanded={importMenuOpen}
              onClick={() => {
                setOpenFileMenu(null);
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
                    openNewFolderForm(selectedFolder !== undefined ? `${selectedFolder}/` : '');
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
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 2-Tab Segmented Switcher (`我的项目` | `模块库`) */}
      <div className="shrink-0 border-b border-border-subtle bg-surface-panel px-2.5 py-2">
        <div
          role="tablist"
          data-explorer-tabs="true"
          aria-label={formatFluentMessage(l10n, 'lanes-explorer-tabs-aria')}
          className="grid grid-cols-2 gap-1 rounded-lg border border-border-subtle bg-surface-canvas p-0.5"
        >
          <button
            type="button"
            role="tab"
            data-explorer-tab="projects"
            aria-selected={activeTab === 'projects'}
            onClick={() => setActiveTab('projects')}
            className={cn(
              'flex h-7 min-w-0 items-center justify-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition-colors cursor-pointer',
              activeTab === 'projects'
                ? 'bg-surface-panel text-fg-primary shadow-2xs ring-1 ring-inset ring-border-strong/60'
                : 'text-fg-secondary hover:text-fg-primary',
            )}
          >
            <Play
              className={cn(
                'h-3 w-3 shrink-0',
                activeTab === 'projects' ? 'text-status-success' : 'text-fg-muted',
              )}
              aria-hidden="true"
            />
            <span className="truncate">
              {formatFluentMessage(l10n, 'lanes-explorer-projects-heading')}
            </span>
            <span className="shrink-0 rounded-full bg-surface-elevated/90 px-1.5 font-mono text-[10px] leading-4 text-fg-muted">
              {filteredProjects.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            data-explorer-tab="library"
            aria-selected={activeTab === 'library'}
            onClick={() => setActiveTab('library')}
            className={cn(
              'flex h-7 min-w-0 items-center justify-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition-colors cursor-pointer',
              activeTab === 'library'
                ? 'bg-surface-panel text-fg-primary shadow-2xs ring-1 ring-inset ring-border-strong/60'
                : 'text-fg-secondary hover:text-fg-primary',
            )}
          >
            <Package
              className={cn(
                'h-3 w-3 shrink-0',
                activeTab === 'library' ? 'text-accent-primary' : 'text-fg-muted',
              )}
              aria-hidden="true"
            />
            <span className="truncate">
              {formatFluentMessage(l10n, 'lanes-explorer-library-tab')}
            </span>
            <span className="shrink-0 rounded-full bg-surface-elevated/90 px-1.5 font-mono text-[10px] leading-4 text-fg-muted">
              {filteredLibraryModules.length}
            </span>
          </button>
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
              ref={newFolderInputRef}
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

      {/* Compact Inline Import Status Pill */}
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

      {/* Search & Contextual Create Row */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-border-subtle bg-surface-panel px-2.5 py-2">
        <div className="relative min-w-0 flex-1">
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
            className="h-7 border-border-subtle bg-surface-canvas/85 pl-7 pr-6 text-xs focus-visible:border-accent-primary focus-visible:bg-surface-canvas"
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

        {activeTab === 'projects' ? (
          <Button
            variant="outline"
            size="sm"
            className="h-7 shrink-0 gap-1 border-border-subtle bg-surface-canvas px-2 text-[11px] font-medium text-fg-primary shadow-2xs hover:border-border-strong hover:bg-surface-elevated"
            disabled={creatingItem}
            data-explorer-new-project="true"
            data-explorer-new-btn="true"
            onClick={() => {
              void onCreateProject(selectedFolder);
            }}
          >
            <Plus className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-explorer-new-project-btn')}</span>
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            className="h-7 shrink-0 gap-1 border-border-subtle bg-surface-canvas px-2 text-[11px] font-medium text-fg-primary shadow-2xs hover:border-border-strong hover:bg-surface-elevated"
            disabled={creatingItem}
            data-explorer-new-library-layer="true"
            data-explorer-new-btn="true"
            onClick={() => {
              void onCreateLibraryLayer(selectedFolder);
            }}
          >
            <Plus className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-explorer-new-library-btn')}</span>
          </Button>
        )}

        <Button
          variant="outline"
          size="icon"
          className="h-7 w-7 shrink-0 border-border-subtle bg-surface-canvas text-fg-secondary shadow-2xs hover:border-border-strong hover:bg-surface-elevated hover:text-fg-primary"
          data-explorer-quick-new-folder="true"
          aria-label={formatFluentAttribute(l10n, 'lanes-explorer-quick-new-folder', 'aria-label')}
          title={formatFluentAttribute(l10n, 'lanes-explorer-quick-new-folder', 'title')}
          onClick={() => {
            openNewFolderForm(selectedFolder !== undefined ? `${selectedFolder}/` : '');
          }}
        >
          <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </div>

      {/* Full-Height Active Tab Panel (`我的项目` or `模块库`) */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeTab === 'projects' ? (
          <section
            role="tabpanel"
            data-explorer-projects-section="true"
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <div
              data-explorer-projects-body="true"
              onScroll={handlePaneScroll}
              className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5"
            >
              {projectFolderTree.roots.length === 0 && projectGroups.rootFiles.length === 0 ? (
                <p className="rounded-md border border-dashed border-border-subtle px-2.5 py-3 text-center text-[11px] text-fg-muted">
                  {formatFluentMessage(
                    l10n,
                    isFiltering ? 'lanes-explorer-search-empty' : 'lanes-explorer-projects-empty',
                  )}
                </p>
              ) : (
                <ul className="space-y-0.5">
                  {projectFolderTree.roots.map((node) => (
                    <ExplorerFolderBranch
                      key={`projects:${node.path}`}
                      section="projects"
                      node={node}
                      filesByFolder={projectGroups.filesByFolder}
                      localChildrenByProject={localChildrenByProject}
                      isFiltering={isFiltering}
                      selectedFolder={selectedFolder}
                      collapsedPaths={collapsedPaths}
                      activeRootId={activeRootId}
                      activeProjectRoot={activeProjectRoot}
                      focus={focus}
                      openFileMenu={openFileMenu}
                      deletingLayerId={deletingLayerId}
                      creatingItem={creatingItem}
                      draggingLayer={draggingLayer}
                      canAddBaseCheck={canAddBaseCheck}
                      onToggleCollapse={handleToggleCollapse}
                      onSelectFolder={handleSelectFolder}
                      onQuickCreateInFolder={handleQuickCreateInFolder}
                      onRequestNewSubfolder={(folderPath) => {
                        expandFolderAncestors('projects', folderPath);
                        openNewFolderForm(`${folderPath}/`);
                      }}
                      onRenameFolder={handleRequestRenameFolder}
                      onDeleteEmptyFolder={handleDeleteEmptyFolder}
                      onDropLayerIntoFolder={handleDropLayerIntoFolder}
                      onLayerDragStart={(layerId, sec) =>
                        setDraggingLayer({ layerId, section: sec })
                      }
                      onLayerDragEnd={() => setDraggingLayer(null)}
                      onOpenLayer={onOpenLayer}
                      onOpenProjectLocalLayer={onOpenProjectLocalLayer}
                      onToggleFileMenu={handleToggleFileMenu}
                      onCloseFileMenu={() => setOpenFileMenu(null)}
                      onCreateLocalLayerForProject={onCreateLocalLayerForProject}
                      onAddBaseLayer={onAddBaseLayer}
                      onForkIntoCurrentProject={onForkIntoCurrentProject}
                      onPublishLocalToLibrary={onPublishLocalToLibrary}
                      {...(onSaveLayerAsModule !== undefined ? { onSaveLayerAsModule } : {})}
                      {...(onSaveLocalAsModule !== undefined ? { onSaveLocalAsModule } : {})}
                      onRequestMoveLayer={handleRequestMoveLayer}
                      onExportLayer={onExportLayer}
                      onDeleteLayer={onDeleteLayer}
                      {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
                    />
                  ))}

                  {projectGroups.rootFiles.map((project) => (
                    <ExplorerFileRow
                      key={project.id}
                      section="projects"
                      layer={project}
                      localChildren={localChildrenByProject.get(project.id) ?? []}
                      isFiltering={isFiltering}
                      collapsedPaths={collapsedPaths}
                      activeRootId={activeRootId}
                      activeProjectRoot={activeProjectRoot}
                      focus={focus}
                      canAddAsBase={canAddBaseCheck(project.id)}
                      openFileMenu={openFileMenu}
                      deletingLayerId={deletingLayerId}
                      isDragging={draggingLayer?.layerId === project.id}
                      onToggleCollapse={handleToggleCollapse}
                      onOpenLayer={onOpenLayer}
                      onOpenProjectLocalLayer={onOpenProjectLocalLayer}
                      onToggleMenu={handleToggleFileMenu}
                      onCloseMenu={() => setOpenFileMenu(null)}
                      onCreateLocalLayerForProject={onCreateLocalLayerForProject}
                      onAddBaseLayer={onAddBaseLayer}
                      onForkIntoCurrentProject={onForkIntoCurrentProject}
                      onPublishLocalToLibrary={onPublishLocalToLibrary}
                      {...(onSaveLayerAsModule !== undefined ? { onSaveLayerAsModule } : {})}
                      {...(onSaveLocalAsModule !== undefined ? { onSaveLocalAsModule } : {})}
                      onRequestMove={handleRequestMoveLayer}
                      onExportLayer={onExportLayer}
                      onDeleteLayer={onDeleteLayer}
                      onLayerDragStart={(layerId, sec) =>
                        setDraggingLayer({ layerId, section: sec })
                      }
                      onLayerDragEnd={() => setDraggingLayer(null)}
                      {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
                    />
                  ))}
                </ul>
              )}
            </div>
          </section>
        ) : (
          <section
            role="tabpanel"
            data-explorer-library-section="true"
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <div
              data-explorer-library-body="true"
              onScroll={handlePaneScroll}
              className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5"
            >
              {libraryFolderTree.roots.length === 0 && libraryGroups.rootFiles.length === 0 ? (
                <p className="rounded-md border border-dashed border-border-subtle px-2.5 py-3 text-center text-[11px] text-fg-muted">
                  {formatFluentMessage(
                    l10n,
                    isFiltering ? 'lanes-explorer-search-empty' : 'lanes-explorer-library-empty',
                  )}
                </p>
              ) : (
                <ul className="space-y-0.5">
                  {libraryFolderTree.roots.map((node) => (
                    <ExplorerFolderBranch
                      key={`library:${node.path}`}
                      section="library"
                      node={node}
                      filesByFolder={libraryGroups.filesByFolder}
                      localChildrenByProject={localChildrenByProject}
                      isFiltering={isFiltering}
                      selectedFolder={selectedFolder}
                      collapsedPaths={collapsedPaths}
                      activeRootId={activeRootId}
                      activeProjectRoot={activeProjectRoot}
                      focus={focus}
                      openFileMenu={openFileMenu}
                      deletingLayerId={deletingLayerId}
                      creatingItem={creatingItem}
                      draggingLayer={draggingLayer}
                      canAddBaseCheck={canAddBaseCheck}
                      onToggleCollapse={handleToggleCollapse}
                      onSelectFolder={handleSelectFolder}
                      onQuickCreateInFolder={handleQuickCreateInFolder}
                      onRequestNewSubfolder={(folderPath) => {
                        expandFolderAncestors('library', folderPath);
                        openNewFolderForm(`${folderPath}/`);
                      }}
                      onRenameFolder={handleRequestRenameFolder}
                      onDeleteEmptyFolder={handleDeleteEmptyFolder}
                      onDropLayerIntoFolder={handleDropLayerIntoFolder}
                      onLayerDragStart={(layerId, sec) =>
                        setDraggingLayer({ layerId, section: sec })
                      }
                      onLayerDragEnd={() => setDraggingLayer(null)}
                      onOpenLayer={onOpenLayer}
                      onOpenProjectLocalLayer={onOpenProjectLocalLayer}
                      onToggleFileMenu={handleToggleFileMenu}
                      onCloseFileMenu={() => setOpenFileMenu(null)}
                      onCreateLocalLayerForProject={onCreateLocalLayerForProject}
                      onAddBaseLayer={onAddBaseLayer}
                      onForkIntoCurrentProject={onForkIntoCurrentProject}
                      onPublishLocalToLibrary={onPublishLocalToLibrary}
                      {...(onSaveLayerAsModule !== undefined ? { onSaveLayerAsModule } : {})}
                      {...(onSaveLocalAsModule !== undefined ? { onSaveLocalAsModule } : {})}
                      onRequestMoveLayer={handleRequestMoveLayer}
                      onExportLayer={onExportLayer}
                      onDeleteLayer={onDeleteLayer}
                      {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
                    />
                  ))}

                  {libraryGroups.rootFiles.map((layer) => (
                    <ExplorerFileRow
                      key={layer.id}
                      section="library"
                      layer={layer}
                      localChildren={[]}
                      isFiltering={isFiltering}
                      collapsedPaths={collapsedPaths}
                      activeRootId={activeRootId}
                      activeProjectRoot={activeProjectRoot}
                      focus={focus}
                      canAddAsBase={canAddBaseCheck(layer.id)}
                      openFileMenu={openFileMenu}
                      deletingLayerId={deletingLayerId}
                      isDragging={draggingLayer?.layerId === layer.id}
                      onToggleCollapse={handleToggleCollapse}
                      onOpenLayer={onOpenLayer}
                      onOpenProjectLocalLayer={onOpenProjectLocalLayer}
                      onToggleMenu={handleToggleFileMenu}
                      onCloseMenu={() => setOpenFileMenu(null)}
                      onCreateLocalLayerForProject={onCreateLocalLayerForProject}
                      onAddBaseLayer={onAddBaseLayer}
                      onForkIntoCurrentProject={onForkIntoCurrentProject}
                      onPublishLocalToLibrary={onPublishLocalToLibrary}
                      {...(onSaveLayerAsModule !== undefined ? { onSaveLayerAsModule } : {})}
                      {...(onSaveLocalAsModule !== undefined ? { onSaveLocalAsModule } : {})}
                      onRequestMove={handleRequestMoveLayer}
                      onExportLayer={onExportLayer}
                      onDeleteLayer={onDeleteLayer}
                      onLayerDragStart={(layerId, sec) =>
                        setDraggingLayer({ layerId, section: sec })
                      }
                      onLayerDragEnd={() => setDraggingLayer(null)}
                      {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
                    />
                  ))}
                </ul>
              )}
            </div>
          </section>
        )}
      </div>

      {/* Collapsible Project-Scoped Media Assets Section */}
      <section
        data-explorer-media-section="true"
        data-explorer-media-scope-active={
          mediaScope === 'all' && hasCrossProjectMedia ? 'all' : 'project'
        }
        className="flex shrink-0 flex-col border-t border-border-subtle bg-surface-canvas/55"
      >
        <input
          ref={mediaFileInputRef}
          type="file"
          multiple={true}
          accept={ACCEPTED_EXPLORER_MEDIA_ATTR}
          data-explorer-media-upload-input="true"
          className="hidden"
          onChange={handleMediaFileInputChange}
        />

        <div className="flex h-7 w-full items-center justify-between gap-1 px-2 text-[11px] font-medium text-fg-secondary">
          <button
            type="button"
            data-explorer-media-toggle="true"
            aria-expanded={mediaSectionOpen}
            aria-label={formatFluentMessage(l10n, 'lanes-explorer-media-toggle-aria')}
            onClick={() => {
              userToggledMediaSectionRef.current = true;
              setMediaSectionOpen((prev) => !prev);
            }}
            className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left transition-colors hover:text-fg-primary cursor-pointer"
          >
            {mediaSectionOpen ? (
              <ChevronDown className="h-3 w-3 shrink-0 text-fg-muted" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3 w-3 shrink-0 text-fg-muted" aria-hidden="true" />
            )}
            <ImageIcon className="h-3 w-3 shrink-0 text-accent-primary" aria-hidden="true" />
            <span className="truncate">
              {formatFluentMessage(l10n, 'lanes-explorer-media-heading')}
            </span>
          </button>

          <div className="flex shrink-0 items-center gap-1">
            <span
              data-explorer-media-count={projectMediaAssets.length}
              className="shrink-0 rounded-full bg-surface-panel px-1.5 font-mono text-[10px] leading-4 text-fg-muted ring-1 ring-inset ring-border-subtle"
            >
              {projectMediaAssets.length}
            </span>
            <button
              type="button"
              data-explorer-media-upload-btn="true"
              disabled={uploadingMedia}
              aria-label={
                uploadingMedia
                  ? formatFluentMessage(l10n, 'lanes-explorer-media-uploading')
                  : formatFluentAttribute(l10n, 'lanes-explorer-media-upload-btn', 'aria-label')
              }
              title={
                uploadingMedia
                  ? formatFluentMessage(l10n, 'lanes-explorer-media-uploading')
                  : formatFluentAttribute(l10n, 'lanes-explorer-media-upload-btn', 'title')
              }
              onClick={() => {
                mediaFileInputRef.current?.click();
              }}
              className="flex h-5 w-5 items-center justify-center rounded text-fg-muted transition-colors hover:bg-surface-elevated hover:text-accent-primary disabled:opacity-50 cursor-pointer"
            >
              {uploadingMedia ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-3 w-3" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {mediaSectionOpen && (
          <div className="border-t border-border-subtle/70">
            {hasCrossProjectMedia && (
              <div
                data-explorer-media-scope-bar="true"
                className="flex items-center gap-1 border-b border-border-subtle/60 bg-surface-panel/50 px-2 py-1"
              >
                <button
                  type="button"
                  data-explorer-media-scope="project"
                  aria-pressed={mediaScope === 'project'}
                  onClick={() => setMediaScope('project')}
                  className={cn(
                    'flex-1 truncate rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors cursor-pointer',
                    mediaScope === 'project'
                      ? 'bg-accent-primary/15 text-accent-primary'
                      : 'text-fg-muted hover:bg-surface-elevated hover:text-fg-primary',
                  )}
                >
                  {formatFluentMessage(l10n, 'lanes-explorer-media-scope-project', {
                    count: projectMediaAssets.length,
                  })}
                </button>
                <button
                  type="button"
                  data-explorer-media-scope="all"
                  aria-pressed={mediaScope === 'all'}
                  onClick={() => setMediaScope('all')}
                  className={cn(
                    'flex-1 truncate rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors cursor-pointer',
                    mediaScope === 'all'
                      ? 'bg-accent-primary/15 text-accent-primary'
                      : 'text-fg-muted hover:bg-surface-elevated hover:text-fg-primary',
                  )}
                >
                  {formatFluentMessage(l10n, 'lanes-explorer-media-scope-all', {
                    total: workspaceMediaAssets.length,
                  })}
                </button>
              </div>
            )}

            {displayedMediaAssets.length === 0 ? (
              <p
                data-explorer-media-empty="true"
                className="px-2.5 py-2 text-center text-[10px] leading-relaxed text-fg-muted"
              >
                {formatFluentMessage(l10n, 'lanes-explorer-media-empty')}
              </p>
            ) : (
              <ul
                data-explorer-media-list="true"
                className="max-h-36 space-y-0.5 overflow-y-auto px-1.5 py-1"
              >
                {displayedMediaAssets.map((asset) => {
                  const isImage = asset.mimeType.startsWith('image/');
                  let thumbUrl: string | undefined;
                  if (isImage) {
                    try {
                      thumbUrl = resolveCasAssetUrl(asset.uri);
                    } catch {
                      thumbUrl = undefined;
                    }
                  }
                  const mentionToken =
                    asset.relPath !== undefined
                      ? formatFileMention(asset.relPath)
                      : formatCasMention(asset.sha256);
                  const displayPath = asset.relPath ?? asset.label;
                  const canOpenFile =
                    asset.relPath !== undefined && onOpenWorkspaceFile !== undefined;
                  return (
                    <li
                      key={asset.uri}
                      data-explorer-media-item={asset.sha256}
                      data-explorer-media-path={asset.relPath ?? ''}
                      className="group flex items-center justify-between gap-1.5 rounded-md px-1.5 py-1 text-[11px] text-fg-secondary transition-colors hover:bg-surface-elevated/80 hover:text-fg-primary"
                    >
                      {canOpenFile ? (
                        <button
                          type="button"
                          onClick={() => {
                            if (asset.relPath !== undefined) {
                              onOpenWorkspaceFile?.(asset.relPath);
                            }
                          }}
                          className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer"
                        >
                          {thumbUrl !== undefined ? (
                            <img
                              src={thumbUrl}
                              alt={asset.label}
                              className="h-5 w-5 shrink-0 rounded border border-border-subtle bg-surface-canvas object-cover"
                            />
                          ) : (
                            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-border-subtle bg-surface-canvas text-accent-primary">
                              <FileAudio className="h-3 w-3" aria-hidden="true" />
                            </span>
                          )}
                          <span
                            className="min-w-0 flex-1 truncate font-mono text-[10px]"
                            title={displayPath}
                          >
                            {displayPath}
                          </span>
                        </button>
                      ) : (
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          {thumbUrl !== undefined ? (
                            <img
                              src={thumbUrl}
                              alt={asset.label}
                              className="h-5 w-5 shrink-0 rounded border border-border-subtle bg-surface-canvas object-cover"
                            />
                          ) : (
                            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-border-subtle bg-surface-canvas text-accent-primary">
                              <FileAudio className="h-3 w-3" aria-hidden="true" />
                            </span>
                          )}
                          <span className="min-w-0 flex-1 truncate" title={displayPath}>
                            {displayPath}
                          </span>
                        </div>
                      )}
                      {onReferenceInAiChat !== undefined && (
                        <AiReferenceButton
                          mention={mentionToken}
                          onReference={onReferenceInAiChat}
                          className="h-5 w-5 opacity-60 hover:bg-surface-canvas group-hover:opacity-100 focus-visible:opacity-100"
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Selected Folder Footer Indicator */}
      {selectedFolder !== undefined && (
        <div className="flex shrink-0 items-center justify-between gap-1.5 border-t border-border-subtle bg-surface-canvas/70 px-2.5 py-1 text-[10px] text-fg-muted">
          <div className="flex min-w-0 items-center gap-1">
            <Folder className="h-3 w-3 shrink-0 text-accent-primary" aria-hidden="true" />
            <span className="truncate font-mono">{selectedFolder}</span>
          </div>
          <button
            type="button"
            aria-label={formatFluentMessage(l10n, 'common-action-close')}
            onClick={() => setSelectedFolderForSection(activeTab, undefined)}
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

      <ImageGenDialog
        open={imageGenOpen}
        onOpenChange={setImageGenOpen}
        rpc={rpc}
        {...(onOpenSettings !== undefined ? { onOpenSettings } : {})}
        {...(activeProjectId !== undefined ? { projectId: activeProjectId } : {})}
        {...(mediaAssets !== undefined ? { availableMediaAssets: projectMediaAssets } : {})}
        defaultTags={['studio']}
        onMediaSaved={(output) => {
          onMediaAssetsChanged?.();
          onStatusNotice(
            formatFluentMessage(l10n, 'lanes-explorer-ai-image-saved', {
              uri: output.asset.uri,
            }),
          );
        }}
        onGenerated={(output) => {
          onMediaAssetsChanged?.();
          if (typeof navigator !== 'undefined' && navigator.clipboard) {
            void navigator.clipboard.writeText(output.asset.uri).catch(() => undefined);
          }
          onStatusNotice(
            formatFluentMessage(l10n, 'lanes-explorer-ai-image-copied', {
              uri: output.asset.uri,
            }),
          );
        }}
      />
    </aside>
  );
}
