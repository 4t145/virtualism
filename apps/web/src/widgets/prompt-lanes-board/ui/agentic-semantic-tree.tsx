import { useLocalization } from '@fluent/react';
import {
  formatFileMention,
  type WorkspaceEntryNode,
  type WorkspaceRelPath,
} from '@virtualism/shared';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Database,
  Dices,
  FileAudio,
  FileText,
  Folder,
  FolderOpen,
  FolderTree,
  Image as ImageIcon,
  ImagePlus,
  LayoutPanelTop,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Puzzle,
  SlidersHorizontal,
  Sparkles,
  Table2,
  Trash2,
  User,
  UserCheck,
  X,
  Zap,
} from 'lucide-react';
import {
  type ChangeEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Button, cn } from '../../../shared/ui.ts';
import {
  resolveSemanticDirectoryL10nKey,
  type SemanticIconKind,
  type SemanticWorkspaceIndex,
} from '../model/semantic-file-lens.ts';
import { resolveTreeEntryShortcut } from '../model/tree-shortcuts.ts';
import { isProtectedWorkspaceEntryPath } from '../model/workspace-files-store.ts';
import { AiReferenceButton } from './ai-reference-button.tsx';

function renderSemanticIcon(icon: SemanticIconKind) {
  const cls = 'h-3.5 w-3.5 shrink-0 text-accent-primary';
  switch (icon) {
    case 'manifest':
      return <SlidersHorizontal className={cls} aria-hidden="true" />;
    case 'state':
      return <Database className={cls} aria-hidden="true" />;
    case 'prompt':
      return <Sparkles className={cls} aria-hidden="true" />;
    case 'lore':
      return <BookOpen className={cls} aria-hidden="true" />;
    case 'trigger':
      return <Zap className={cls} aria-hidden="true" />;
    case 'actor':
      return <User className={cls} aria-hidden="true" />;
    case 'player':
      return <UserCheck className={cls} aria-hidden="true" />;
    case 'opening':
      return <BookOpen className={cls} aria-hidden="true" />;
    case 'table':
      return <Table2 className={cls} aria-hidden="true" />;
    case 'script':
      return <Dices className={cls} aria-hidden="true" />;
    case 'ui':
      return <LayoutPanelTop className={cls} aria-hidden="true" />;
    case 'image':
      return <ImageIcon className={cls} aria-hidden="true" />;
    case 'audio':
      return <FileAudio className={cls} aria-hidden="true" />;
    case 'document':
      return <FileText className={cls} aria-hidden="true" />;
    case 'data':
      return <Table2 className={cls} aria-hidden="true" />;
    case 'module':
      return <Puzzle className={cls} aria-hidden="true" />;
  }
}

function filterVisibleAgenticNodes(
  nodes: readonly WorkspaceEntryNode[],
): readonly WorkspaceEntryNode[] {
  const result: WorkspaceEntryNode[] = [];
  for (const node of nodes) {
    if (node.name.startsWith('.')) {
      continue;
    }
    if (node.kind === 'directory') {
      result.push({
        ...node,
        children: filterVisibleAgenticNodes(node.children),
      });
    } else {
      result.push(node);
    }
  }
  return result;
}

function countTreeFiles(nodes: readonly WorkspaceEntryNode[]): number {
  let count = 0;
  for (const node of nodes) {
    if (node.name.startsWith('.')) {
      continue;
    }
    if (node.kind === 'file') {
      count += 1;
    } else {
      count += countTreeFiles(node.children);
    }
  }
  return count;
}

function treeHasEntryPath(
  nodes: readonly WorkspaceEntryNode[],
  targetPath: WorkspaceRelPath,
): boolean {
  for (const node of nodes) {
    if (node.relPath === targetPath) {
      return true;
    }
    if (node.kind === 'directory' && treeHasEntryPath(node.children, targetPath)) {
      return true;
    }
  }
  return false;
}

export interface AgenticSemanticTreePaneProps {
  readonly tree: readonly WorkspaceEntryNode[];
  readonly loading: boolean;
  readonly collapsed: boolean;
  readonly selectedFilePath: WorkspaceRelPath | undefined;
  readonly recentTouchedFiles: readonly string[];
  readonly semanticIndex: SemanticWorkspaceIndex;
  readonly actionError?: string | null;
  readonly onClearActionError?: () => void;
  readonly onDeleteEntry?: (relPath: WorkspaceRelPath) => Promise<boolean>;
  readonly onToggleCollapsed: () => void;
  readonly onSelectFile: (relPath: WorkspaceRelPath) => void;
  readonly onUploadAssetFiles: (files: readonly File[]) => Promise<void>;
  readonly onOpenImageGen?: () => void;
  readonly onReferenceInAiChat: (mention: string) => void;
}

export function AgenticSemanticTreePane({
  tree,
  loading,
  collapsed,
  selectedFilePath,
  recentTouchedFiles,
  semanticIndex,
  actionError,
  onClearActionError,
  onDeleteEntry,
  onToggleCollapsed,
  onSelectFile,
  onUploadAssetFiles,
  onOpenImageGen,
  onReferenceInAiChat,
}: AgenticSemanticTreePaneProps) {
  const { l10n } = useLocalization();
  const [collapsedDirs, setCollapsedDirs] = useState<ReadonlySet<string>>(() => new Set());
  const [pendingDeletePath, setPendingDeletePath] = useState<WorkspaceRelPath | null>(null);
  const [deletingPath, setDeletingPath] = useState<WorkspaceRelPath | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const visibleTree = useMemo(() => filterVisibleAgenticNodes(tree), [tree]);
  const touchedSet = useMemo(() => new Set(recentTouchedFiles), [recentTouchedFiles]);
  const totalFiles = useMemo(() => countTreeFiles(visibleTree), [visibleTree]);

  useEffect(() => {
    if (collapsed) {
      setPendingDeletePath(null);
      return;
    }
    if (pendingDeletePath !== null && !treeHasEntryPath(visibleTree, pendingDeletePath)) {
      setPendingDeletePath(null);
    }
  }, [collapsed, visibleTree, pendingDeletePath]);

  useEffect(() => {
    if (pendingDeletePath === null || deletingPath !== null) {
      return undefined;
    }
    const handleKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setPendingDeletePath(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [pendingDeletePath, deletingPath]);

  const handleConfirmDelete = useCallback(
    async (relPath: WorkspaceRelPath): Promise<void> => {
      if (onDeleteEntry === undefined || deletingPath !== null) {
        return;
      }
      setDeletingPath(relPath);
      try {
        await onDeleteEntry(relPath);
      } finally {
        setDeletingPath((prev) => (prev === relPath ? null : prev));
        setPendingDeletePath((prev) => (prev === relPath ? null : prev));
      }
    },
    [onDeleteEntry, deletingPath],
  );

  const toggleDir = useCallback((relPath: string): void => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(relPath)) {
        next.delete(relPath);
      } else {
        next.add(relPath);
      }
      return next;
    });
  }, []);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = event.target.files !== null ? Array.from(event.target.files) : [];
    event.target.value = '';
    if (files.length > 0) {
      void onUploadAssetFiles(files);
    }
  };

  const handleRowKeyDown = (
    event: KeyboardEvent<HTMLElement>,
    relPath: WorkspaceRelPath,
    canDelete: boolean,
  ): void => {
    if (!canDelete || deletingPath !== null) {
      return;
    }
    if (resolveTreeEntryShortcut(event) === 'delete') {
      event.preventDefault();
      event.stopPropagation();
      setPendingDeletePath(relPath);
    }
  };

  if (collapsed) {
    return (
      <aside
        data-agentic-file-tree="collapsed"
        className="flex h-full min-h-0 w-10 shrink-0 flex-col items-center gap-2 border-r border-border-subtle bg-surface-panel py-2"
      >
        <Button
          type="button"
          variant="ghost"
          size="icon"
          data-agentic-expand-tree="true"
          aria-label={formatFluentAttribute(l10n, 'lanes-agentic-tree-expand-btn', 'aria-label')}
          title={formatFluentAttribute(l10n, 'lanes-agentic-tree-expand-btn', 'title')}
          onClick={onToggleCollapsed}
          className="h-7 w-7"
        >
          <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
        </Button>

        <span className="rounded-full bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] text-fg-muted ring-1 ring-inset ring-border-subtle">
          {totalFiles}
        </span>
      </aside>
    );
  }

  const renderNode = (node: WorkspaceEntryNode, depth: number) => {
    const indentPx = 8 + depth * 12;
    const canDelete = onDeleteEntry !== undefined && !isProtectedWorkspaceEntryPath(node.relPath);
    const isArmed = pendingDeletePath === node.relPath;
    const isDeleting = deletingPath === node.relPath;

    if (node.kind === 'directory') {
      const isDirCollapsed = collapsedDirs.has(node.relPath);
      const l10nDirKey = resolveSemanticDirectoryL10nKey(node.relPath);
      const displayDirName =
        l10nDirKey !== undefined ? formatFluentMessage(l10n, l10nDirKey) : node.name;
      const childCount = countTreeFiles(node.children);

      return (
        <div key={node.relPath}>
          <section
            aria-label={node.relPath}
            data-agentic-tree-dir-row={node.relPath}
            style={{ paddingLeft: `${indentPx}px` }}
            onKeyDown={(e) => handleRowKeyDown(e, node.relPath, canDelete)}
            className={cn(
              'group flex items-center justify-between gap-1 rounded-lg py-1.5 pr-1.5 text-xs font-medium transition-colors',
              isArmed
                ? 'bg-status-danger/10 text-fg-primary ring-1 ring-inset ring-status-danger/30'
                : 'text-fg-secondary hover:bg-surface-elevated hover:text-fg-primary',
            )}
          >
            <button
              type="button"
              data-agentic-tree-dir={node.relPath}
              title={node.relPath}
              onClick={() => toggleDir(node.relPath)}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer"
            >
              {isDirCollapsed ? (
                <ChevronRight className="h-3 w-3 shrink-0 text-fg-muted" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3 w-3 shrink-0 text-fg-muted" aria-hidden="true" />
              )}
              {isDirCollapsed ? (
                <Folder className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
              ) : (
                <FolderOpen
                  className="h-3.5 w-3.5 shrink-0 text-accent-primary"
                  aria-hidden="true"
                />
              )}
              <span className="min-w-0 flex-1 truncate">{displayDirName}</span>
              <span className="shrink-0 font-mono text-[10px] text-fg-muted">{childCount}</span>
            </button>

            {canDelete && (
              <div
                className={cn(
                  'flex shrink-0 items-center gap-0.5 transition-opacity',
                  isArmed
                    ? 'opacity-100'
                    : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100',
                )}
              >
                {isArmed ? (
                  <>
                    <button
                      type="button"
                      disabled={isDeleting}
                      data-agentic-confirm-delete={node.relPath}
                      aria-label={formatFluentAttribute(
                        l10n,
                        'lanes-ws-confirm-delete-dir-aria',
                        'aria-label',
                        { path: node.relPath },
                      )}
                      title={formatFluentAttribute(
                        l10n,
                        'lanes-ws-confirm-delete-dir-aria',
                        'title',
                        { path: node.relPath },
                      )}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleConfirmDelete(node.relPath);
                      }}
                      className="inline-flex h-5 w-5 items-center justify-center rounded bg-status-danger/15 text-status-danger transition-colors hover:bg-status-danger/25 disabled:opacity-60 cursor-pointer"
                    >
                      {isDeleting ? (
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Check className="h-3 w-3" aria-hidden="true" />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={isDeleting}
                      data-agentic-cancel-delete={node.relPath}
                      aria-label={formatFluentAttribute(
                        l10n,
                        'lanes-ws-cancel-delete-aria',
                        'aria-label',
                      )}
                      title={formatFluentAttribute(l10n, 'lanes-ws-cancel-delete-aria', 'title')}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPendingDeletePath(null);
                      }}
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-fg-muted transition-colors hover:bg-surface-canvas hover:text-fg-primary disabled:opacity-60 cursor-pointer"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    data-agentic-delete-entry={node.relPath}
                    aria-label={formatFluentAttribute(
                      l10n,
                      'lanes-ws-delete-dir-aria',
                      'aria-label',
                      { path: node.relPath },
                    )}
                    title={formatFluentAttribute(l10n, 'lanes-ws-delete-dir-aria', 'title', {
                      path: node.relPath,
                    })}
                    onClick={(e) => {
                      e.stopPropagation();
                      setPendingDeletePath(node.relPath);
                    }}
                    className="inline-flex h-5 w-5 items-center justify-center rounded text-fg-muted transition-colors hover:bg-status-danger/15 hover:text-status-danger cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
          </section>
          {!isDirCollapsed && node.children.map((child) => renderNode(child, depth + 1))}
        </div>
      );
    }

    const presentation = semanticIndex.resolveFile(node.relPath, {
      ...(node.mimeType !== undefined ? { mimeType: node.mimeType } : {}),
      ...(node.assetUri !== undefined ? { assetUri: node.assetUri } : {}),
      isBinary: node.isBinary,
    });
    const displayTitle =
      presentation.titleSource.kind === 'fluent'
        ? formatFluentMessage(l10n, presentation.titleSource.messageId)
        : presentation.titleSource.text;
    const isSelected = selectedFilePath === node.relPath;
    const isRecentlyTouched = touchedSet.has(node.relPath);

    return (
      <section
        key={node.relPath}
        aria-label={node.relPath}
        data-agentic-tree-file-row={node.relPath}
        style={{ paddingLeft: `${indentPx + 14}px` }}
        onKeyDown={(e) => handleRowKeyDown(e, node.relPath, canDelete)}
        className={cn(
          'group flex items-center justify-between gap-1 rounded-lg py-1.5 pr-1.5 text-xs transition-colors',
          isArmed
            ? 'bg-status-danger/10 font-medium text-fg-primary ring-1 ring-inset ring-status-danger/30'
            : isSelected
              ? 'bg-accent-primary/15 font-medium text-fg-primary ring-1 ring-inset ring-accent-primary/30'
              : 'text-fg-secondary hover:bg-surface-elevated hover:text-fg-primary',
        )}
      >
        <button
          type="button"
          data-agentic-select-file={node.relPath}
          title={node.relPath}
          onClick={() => onSelectFile(node.relPath)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer"
        >
          {renderSemanticIcon(presentation.icon)}
          <span className="min-w-0 flex-1 truncate">{displayTitle}</span>
          {isRecentlyTouched && (
            <span
              data-agentic-touched-dot={node.relPath}
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent-primary"
              aria-hidden="true"
            />
          )}
        </button>

        <div
          className={cn(
            'flex shrink-0 items-center gap-0.5 transition-opacity',
            isSelected || isArmed
              ? 'opacity-100'
              : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100',
          )}
        >
          {isArmed && canDelete ? (
            <>
              <button
                type="button"
                disabled={isDeleting}
                data-agentic-confirm-delete={node.relPath}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-ws-confirm-delete-file-aria',
                  'aria-label',
                  { path: node.relPath },
                )}
                title={formatFluentAttribute(l10n, 'lanes-ws-confirm-delete-file-aria', 'title', {
                  path: node.relPath,
                })}
                onClick={(e) => {
                  e.stopPropagation();
                  void handleConfirmDelete(node.relPath);
                }}
                className="inline-flex h-5 w-5 items-center justify-center rounded bg-status-danger/15 text-status-danger transition-colors hover:bg-status-danger/25 disabled:opacity-60 cursor-pointer"
              >
                {isDeleting ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : (
                  <Check className="h-3 w-3" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                disabled={isDeleting}
                data-agentic-cancel-delete={node.relPath}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-ws-cancel-delete-aria',
                  'aria-label',
                )}
                title={formatFluentAttribute(l10n, 'lanes-ws-cancel-delete-aria', 'title')}
                onClick={(e) => {
                  e.stopPropagation();
                  setPendingDeletePath(null);
                }}
                className="inline-flex h-5 w-5 items-center justify-center rounded text-fg-muted transition-colors hover:bg-surface-canvas hover:text-fg-primary disabled:opacity-60 cursor-pointer"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </>
          ) : (
            <>
              <AiReferenceButton
                mention={formatFileMention(node.relPath)}
                onReference={onReferenceInAiChat}
                className="h-5 w-5"
              />
              {canDelete && (
                <button
                  type="button"
                  data-agentic-delete-entry={node.relPath}
                  aria-label={formatFluentAttribute(
                    l10n,
                    'lanes-ws-delete-file-aria',
                    'aria-label',
                    { path: node.relPath },
                  )}
                  title={formatFluentAttribute(l10n, 'lanes-ws-delete-file-aria', 'title', {
                    path: node.relPath,
                  })}
                  onClick={(e) => {
                    e.stopPropagation();
                    setPendingDeletePath(node.relPath);
                  }}
                  className="inline-flex h-5 w-5 items-center justify-center rounded text-fg-muted transition-colors hover:bg-status-danger/15 hover:text-status-danger cursor-pointer"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </>
          )}
        </div>
      </section>
    );
  };

  return (
    <aside
      data-agentic-file-tree="expanded"
      className="flex h-full min-h-0 w-56 shrink-0 flex-col border-r border-border-subtle bg-surface-panel xl:w-64"
    >
      <div className="flex h-10 shrink-0 items-center justify-between gap-1 border-b border-border-subtle px-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <FolderTree className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
          <span className="truncate text-xs font-semibold text-fg-primary">
            {formatFluentMessage(l10n, 'lanes-agentic-tree-heading')}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {onOpenImageGen !== undefined && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              data-agentic-tree-ai-image-btn="true"
              aria-label={formatFluentAttribute(l10n, 'lanes-explorer-ai-image-btn', 'aria-label')}
              title={formatFluentAttribute(l10n, 'lanes-explorer-ai-image-btn', 'title')}
              onClick={onOpenImageGen}
              className="h-7 w-7 text-accent-primary"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            data-agentic-tree-upload-btn="true"
            aria-label={formatFluentAttribute(l10n, 'lanes-ws-upload-asset-btn', 'aria-label')}
            title={formatFluentAttribute(l10n, 'lanes-ws-upload-asset-btn', 'title')}
            onClick={() => uploadInputRef.current?.click()}
            className="h-7 w-7"
          >
            <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            data-agentic-collapse-tree="true"
            aria-label={formatFluentAttribute(
              l10n,
              'lanes-agentic-tree-collapse-btn',
              'aria-label',
            )}
            title={formatFluentAttribute(l10n, 'lanes-agentic-tree-collapse-btn', 'title')}
            onClick={onToggleCollapsed}
            className="h-7 w-7"
          >
            <PanelLeftClose className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <input
            ref={uploadInputRef}
            type="file"
            multiple
            data-agentic-tree-upload-input="true"
            accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,audio/mpeg,audio/ogg,audio/wav,audio/webm"
            className="hidden"
            onChange={handleFileChange}
          />
        </div>
      </div>

      {actionError !== undefined && actionError !== null && (
        <div
          role="alert"
          data-agentic-tree-action-error="true"
          className="flex shrink-0 items-center justify-between gap-1.5 border-b border-status-danger/30 bg-status-danger/10 px-2.5 py-1.5 text-[11px] text-status-danger"
        >
          <span className="min-w-0 flex-1 truncate" title={actionError}>
            {actionError}
          </span>
          {onClearActionError !== undefined && (
            <button
              type="button"
              data-agentic-tree-clear-error="true"
              onClick={onClearActionError}
              className="shrink-0 underline cursor-pointer"
            >
              {formatFluentMessage(l10n, 'common-action-close')}
            </button>
          )}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {loading ? (
          <div className="flex items-center justify-center gap-1.5 py-6 text-xs text-fg-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-ws-loading')}</span>
          </div>
        ) : visibleTree.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-fg-muted">
            {formatFluentMessage(l10n, 'lanes-ws-empty-tree')}
          </p>
        ) : (
          <div className="space-y-0.5">{visibleTree.map((node) => renderNode(node, 0))}</div>
        )}
      </div>
    </aside>
  );
}
