import { useLocalization } from '@fluent/react';
import { normalizeFolderPath } from '@virtualism/shared';
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Layers,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Button, cn, Input } from '../../../shared/ui.ts';
import type {
  FolderTreeNode,
  FolderTreeSummary,
  LibraryFolderSelection,
} from '../../../widgets/prompt-lanes-board/model/folder-tags.ts';

export interface FolderTreeSidebarProps {
  readonly tree: FolderTreeSummary;
  readonly selection: LibraryFolderSelection;
  readonly onSelect: (selection: LibraryFolderSelection) => void;
  readonly onCreateFolder: (folderPath: string) => void;
}

interface FolderBranchProps {
  readonly node: FolderTreeNode;
  readonly selection: LibraryFolderSelection;
  readonly collapsedPaths: ReadonlySet<string>;
  readonly onToggleCollapse: (path: string) => void;
  readonly onSelect: (selection: LibraryFolderSelection) => void;
}

function FolderBranch({
  node,
  selection,
  collapsedPaths,
  onToggleCollapse,
  onSelect,
}: FolderBranchProps) {
  const { l10n } = useLocalization();
  const hasChildren = node.children.length > 0;
  const isCollapsed = collapsedPaths.has(node.path);
  const isSelected = selection.kind === 'folder' && selection.path === node.path;
  const indentPadding = Math.min(node.depth, 5) * 12;

  return (
    <li className="space-y-0.5">
      <div
        style={indentPadding > 0 ? { paddingLeft: `${indentPadding}px` } : undefined}
        className="flex items-center gap-0.5"
      >
        {hasChildren ? (
          <button
            type="button"
            data-folder-expand={node.path}
            aria-expanded={!isCollapsed}
            aria-label={formatFluentAttribute(l10n, 'library-folder-toggle-aria', 'aria-label', {
              name: node.name,
            })}
            onClick={() => onToggleCollapse(node.path)}
            className="flex h-6 w-5 shrink-0 items-center justify-center rounded text-fg-muted hover:bg-surface-elevated hover:text-fg-primary cursor-pointer"
          >
            {isCollapsed ? (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        ) : (
          <span className="h-6 w-5 shrink-0" aria-hidden="true" />
        )}

        <button
          type="button"
          data-folder-node={node.path}
          aria-current={isSelected ? 'true' : undefined}
          onClick={() => onSelect({ kind: 'folder', path: node.path })}
          className={cn(
            'flex min-w-0 flex-1 items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors cursor-pointer',
            isSelected
              ? 'bg-accent-primary/15 font-semibold text-accent-primary'
              : 'text-fg-secondary hover:bg-surface-elevated hover:text-fg-primary',
          )}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            {isSelected || (hasChildren && !isCollapsed) ? (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
            )}
            <span className="truncate">{node.name}</span>
          </span>
          <Badge variant="muted" className="shrink-0 px-1.5 py-0 font-mono text-[10px]">
            {node.totalCount}
          </Badge>
        </button>
      </div>

      {hasChildren && !isCollapsed && (
        <ul className="space-y-0.5">
          {node.children.map((child) => (
            <FolderBranch
              key={child.path}
              node={child}
              selection={selection}
              collapsedPaths={collapsedPaths}
              onToggleCollapse={onToggleCollapse}
              onSelect={onSelect}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export function FolderTreeSidebar({
  tree,
  selection,
  onSelect,
  onCreateFolder,
}: FolderTreeSidebarProps) {
  const { l10n } = useLocalization();
  const [collapsedPaths, setCollapsedPaths] = useState<ReadonlySet<string>>(() => new Set());
  const [creating, setCreating] = useState(false);
  const [draftFolder, setDraftFolder] = useState('');
  const [folderError, setFolderError] = useState<string | null>(null);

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

  const handleCreateSubmit = (): void => {
    setFolderError(null);
    const trimmed = draftFolder.trim();
    if (trimmed.length === 0) {
      return;
    }
    try {
      const normalized = normalizeFolderPath(trimmed);
      if (normalized === undefined) {
        setFolderError(formatFluentMessage(l10n, 'library-folder-invalid-error'));
        return;
      }
      onCreateFolder(normalized);
      onSelect({ kind: 'folder', path: normalized });
      setDraftFolder('');
      setCreating(false);
    } catch {
      setFolderError(formatFluentMessage(l10n, 'library-folder-invalid-error'));
    }
  };

  return (
    <aside
      data-library-folder-tree="true"
      aria-label={formatFluentMessage(l10n, 'library-folder-tree-heading')}
      className="flex flex-col gap-2.5 rounded-xl border border-border-subtle bg-surface-panel p-3"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border-subtle pb-2">
        <span className="text-xs font-semibold text-fg-primary">
          {formatFluentMessage(l10n, 'library-folder-tree-heading')}
        </span>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-[11px]"
          data-library-new-folder-btn="true"
          onClick={() => {
            setFolderError(null);
            setDraftFolder(selection.kind === 'folder' ? `${selection.path}/` : '');
            setCreating((prev) => !prev);
          }}
        >
          <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'library-folder-new-btn')}</span>
        </Button>
      </div>

      {creating && (
        <div
          data-library-new-folder-form="true"
          className="space-y-1.5 rounded-lg border border-accent-primary/40 bg-surface-canvas p-2"
        >
          <div className="flex items-center gap-1">
            <Input
              value={draftFolder}
              data-library-new-folder-input="true"
              onChange={(event) => {
                setDraftFolder(event.target.value);
                setFolderError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  handleCreateSubmit();
                } else if (event.key === 'Escape') {
                  setCreating(false);
                  setFolderError(null);
                }
              }}
              placeholder={formatFluentAttribute(l10n, 'library-folder-new-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'library-folder-new-input', 'aria-label')}
              className="h-7 text-xs"
            />
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 shrink-0"
              aria-label={formatFluentMessage(l10n, 'common-action-cancel')}
              onClick={() => {
                setCreating(false);
                setFolderError(null);
              }}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
          {folderError !== null && <p className="text-[11px] text-status-danger">{folderError}</p>}
          <Button
            variant="default"
            size="sm"
            className="h-7 w-full text-xs"
            data-library-new-folder-confirm="true"
            disabled={draftFolder.trim().length === 0}
            onClick={handleCreateSubmit}
          >
            {formatFluentMessage(l10n, 'library-folder-create-confirm')}
          </Button>
        </div>
      )}

      <nav className="space-y-1">
        <button
          type="button"
          data-folder-node="all"
          aria-current={selection.kind === 'all' ? 'true' : undefined}
          onClick={() => onSelect({ kind: 'all' })}
          className={cn(
            'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors cursor-pointer',
            selection.kind === 'all'
              ? 'bg-accent-primary/15 font-semibold text-accent-primary'
              : 'text-fg-secondary hover:bg-surface-elevated hover:text-fg-primary',
          )}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{formatFluentMessage(l10n, 'library-folder-all')}</span>
          </span>
          <Badge variant="muted" className="shrink-0 px-1.5 py-0 font-mono text-[10px]">
            {tree.allCount}
          </Badge>
        </button>

        <button
          type="button"
          data-folder-node="root"
          aria-current={selection.kind === 'root' ? 'true' : undefined}
          onClick={() => onSelect({ kind: 'root' })}
          className={cn(
            'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors cursor-pointer',
            selection.kind === 'root'
              ? 'bg-accent-primary/15 font-semibold text-accent-primary'
              : 'text-fg-secondary hover:bg-surface-elevated hover:text-fg-primary',
          )}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <HardDrive className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{formatFluentMessage(l10n, 'library-folder-root')}</span>
          </span>
          <Badge variant="muted" className="shrink-0 px-1.5 py-0 font-mono text-[10px]">
            {tree.rootCount}
          </Badge>
        </button>

        {tree.roots.length > 0 && (
          <ul className="space-y-0.5 border-t border-border-subtle pt-1.5">
            {tree.roots.map((node) => (
              <FolderBranch
                key={node.path}
                node={node}
                selection={selection}
                collapsedPaths={collapsedPaths}
                onToggleCollapse={handleToggleCollapse}
                onSelect={onSelect}
              />
            ))}
          </ul>
        )}
      </nav>
    </aside>
  );
}
