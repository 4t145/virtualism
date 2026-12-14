import { useLocalization } from '@fluent/react';
import {
  type FoldedLayerComposition,
  formatFileMention,
  type LayerId,
  type SandboxUiSurfaceDef,
  type WorkspaceDiagnostic,
  type WorkspaceEntryNode,
  type WorkspaceFileRole,
} from '@virtualism/shared';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Columns2,
  Copy,
  Database,
  FileCode2,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  User,
  Zap,
} from 'lucide-react';
import {
  type ChangeEvent,
  type KeyboardEvent,
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { resolveCasAssetUrl } from '../../../shared/rpc-client.ts';
import { Badge, Button, cn, Input } from '../../../shared/ui.ts';
import type { WorkspaceFilesStore } from '../model/workspace-files-store.ts';
import { AiReferenceButton } from './ai-reference-button.tsx';
import { SandboxPreviewWorkbench } from './sandbox-preview-workbench.tsx';

function formatByteSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function encodeBrowserFileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    parts.push(String.fromCharCode(...chunk));
  }
  return btoa(parts.join(''));
}

function renderRoleIcon(role: WorkspaceFileRole) {
  const cls = 'h-3.5 w-3.5 shrink-0 text-accent-primary';
  switch (role) {
    case 'manifest':
      return <FileCode2 className={cls} aria-hidden="true" />;
    case 'state':
    case 'table':
      return <Database className={cls} aria-hidden="true" />;
    case 'prompt':
      return <FileText className={cls} aria-hidden="true" />;
    case 'lore':
      return <Zap className={cls} aria-hidden="true" />;
    case 'cast':
      return <User className={cls} aria-hidden="true" />;
    case 'opening':
      return <BookOpen className={cls} aria-hidden="true" />;
    case 'script':
    case 'ui':
      return <Code2 className={cls} aria-hidden="true" />;
    case 'asset':
      return <ImageIcon className={cls} aria-hidden="true" />;
    default:
      return <FileText className={cls} aria-hidden="true" />;
  }
}

export interface WorkspaceFileTreePaneProps {
  readonly filesStore: WorkspaceFilesStore;
  readonly onOpenImageGen?: () => void;
  readonly onReferenceInAiChat?: (mention: string) => void;
}

export function WorkspaceFileTreePane({
  filesStore,
  onOpenImageGen,
  onReferenceInAiChat,
}: WorkspaceFileTreePaneProps) {
  const { l10n } = useLocalization();
  const snap = useSyncExternalStore(
    filesStore.subscribe,
    filesStore.getSnapshot,
    filesStore.getSnapshot,
  );

  const [collapsedDirs, setCollapsedDirs] = useState<ReadonlySet<string>>(() => new Set());
  const [createMode, setCreateMode] = useState<'file' | 'folder' | null>(null);
  const [newPathInput, setNewPathInput] = useState('');
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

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

  const handleSubmitCreate = async (): Promise<void> => {
    const trimmed = newPathInput.trim();
    if (trimmed.length === 0 || createMode === null) {
      return;
    }
    const ok =
      createMode === 'file'
        ? await filesStore.createTextFile(trimmed, '')
        : await filesStore.createFolder(trimmed);
    if (ok) {
      setNewPathInput('');
      setCreateMode(null);
    }
  };

  const handleUploadChange = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file === undefined) {
      return;
    }
    const cleanName =
      file.name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'asset.png';
    const base64 = await encodeBrowserFileToBase64(file);
    await filesStore.uploadBinaryFile(`assets/uploads/${cleanName}`, base64, file.type);
  };

  const renderNode = (node: WorkspaceEntryNode, depth: number) => {
    const indentPx = 8 + depth * 12;
    if (node.kind === 'directory') {
      const collapsed = collapsedDirs.has(node.relPath);
      return (
        <div key={node.relPath}>
          <button
            type="button"
            data-workspace-dir-row={node.relPath}
            onClick={() => toggleDir(node.relPath)}
            style={{ paddingLeft: `${indentPx}px` }}
            className="flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-xs font-medium text-fg-secondary transition-colors hover:bg-surface-elevated hover:text-fg-primary cursor-pointer"
          >
            {collapsed ? (
              <ChevronRight className="h-3 w-3 shrink-0 text-fg-muted" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3 w-3 shrink-0 text-fg-muted" aria-hidden="true" />
            )}
            {collapsed ? (
              <Folder className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
            ) : (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
            )}
            <span className="min-w-0 flex-1 truncate">{node.name}</span>
          </button>
          {!collapsed && node.children.map((child) => renderNode(child, depth + 1))}
        </div>
      );
    }

    const selected = snap.selectedFilePath === node.relPath;
    const isRootManifest = node.relPath === 'project.yaml' || node.relPath === 'layer.yaml';

    return (
      <div
        key={node.relPath}
        data-workspace-file-row={node.relPath}
        style={{ paddingLeft: `${indentPx + 14}px` }}
        className={cn(
          'group flex items-center justify-between gap-1 rounded-md py-1 pr-1.5 text-xs transition-colors',
          selected
            ? 'bg-accent-primary/15 font-medium text-fg-primary'
            : 'text-fg-secondary hover:bg-surface-elevated hover:text-fg-primary',
        )}
      >
        <button
          type="button"
          data-workspace-open-file={node.relPath}
          onClick={() => {
            void filesStore.openFile(node.relPath);
          }}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer"
        >
          {renderRoleIcon(node.role)}
          <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{node.name}</span>
        </button>

        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          {onReferenceInAiChat !== undefined && (
            <AiReferenceButton
              mention={formatFileMention(node.relPath)}
              onReference={onReferenceInAiChat}
              className="h-5 w-5"
            />
          )}
          {!isRootManifest && (
            <button
              type="button"
              data-workspace-delete-file={node.relPath}
              aria-label={formatFluentAttribute(l10n, 'lanes-ws-delete-file-aria', 'aria-label', {
                path: node.relPath,
              })}
              title={formatFluentAttribute(l10n, 'lanes-ws-delete-file-aria', 'title', {
                path: node.relPath,
              })}
              onClick={() => {
                void filesStore.deleteEntry(node.relPath);
              }}
              className="inline-flex h-5 w-5 items-center justify-center rounded text-fg-muted hover:bg-status-danger/15 hover:text-status-danger cursor-pointer"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    );
  };

  const tree = snap.unitSnapshot?.tree ?? [];
  const diagnostics = snap.unitSnapshot?.diagnostics ?? [];

  return (
    <aside
      data-workspace-file-tree-pane="true"
      className="flex min-h-0 w-full flex-1 flex-col bg-surface-panel"
    >
      <div className="flex h-10 shrink-0 items-center justify-between gap-1 border-b border-border-subtle px-2.5">
        <span className="truncate text-xs font-semibold text-fg-primary">
          {formatFluentMessage(l10n, 'lanes-ws-files-heading')}
        </span>

        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            data-workspace-new-file-btn="true"
            aria-label={formatFluentAttribute(l10n, 'lanes-ws-new-file-btn', 'aria-label')}
            title={formatFluentAttribute(l10n, 'lanes-ws-new-file-btn', 'title')}
            onClick={() => {
              setCreateMode((prev) => (prev === 'file' ? null : 'file'));
              setNewPathInput('ui/');
            }}
          >
            <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            data-workspace-new-folder-btn="true"
            aria-label={formatFluentAttribute(l10n, 'lanes-ws-new-folder-btn', 'aria-label')}
            title={formatFluentAttribute(l10n, 'lanes-ws-new-folder-btn', 'title')}
            onClick={() => {
              setCreateMode((prev) => (prev === 'folder' ? null : 'folder'));
              setNewPathInput('assets/');
            }}
          >
            <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            data-workspace-upload-asset-btn="true"
            aria-label={formatFluentAttribute(l10n, 'lanes-ws-upload-asset-btn', 'aria-label')}
            title={formatFluentAttribute(l10n, 'lanes-ws-upload-asset-btn', 'title')}
            onClick={() => uploadInputRef.current?.click()}
          >
            <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          {onOpenImageGen !== undefined && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-6 w-6 text-accent-primary"
              data-workspace-ai-image-btn="true"
              aria-label={formatFluentAttribute(l10n, 'lanes-explorer-ai-image-btn', 'aria-label')}
              title={formatFluentAttribute(l10n, 'lanes-explorer-ai-image-btn', 'title')}
              onClick={onOpenImageGen}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            data-workspace-refresh-tree-btn="true"
            aria-label={formatFluentAttribute(l10n, 'lanes-ws-refresh-btn', 'aria-label')}
            title={formatFluentAttribute(l10n, 'lanes-ws-refresh-btn', 'title')}
            onClick={() => {
              void filesStore.refreshTree();
            }}
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
          </Button>
          <input
            ref={uploadInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
            className="hidden"
            onChange={(e) => {
              void handleUploadChange(e);
            }}
          />
        </div>
      </div>

      {createMode !== null && (
        <div className="flex shrink-0 items-center gap-1 border-b border-border-subtle bg-surface-canvas px-2 py-1.5">
          <Input
            data-workspace-create-path-input="true"
            value={newPathInput}
            onChange={(e) => setNewPathInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleSubmitCreate();
              } else if (e.key === 'Escape') {
                setCreateMode(null);
              }
            }}
            placeholder={formatFluentAttribute(
              l10n,
              createMode === 'file' ? 'lanes-ws-new-file-input' : 'lanes-ws-new-folder-input',
              'placeholder',
            )}
            aria-label={formatFluentAttribute(
              l10n,
              createMode === 'file' ? 'lanes-ws-new-file-input' : 'lanes-ws-new-folder-input',
              'aria-label',
            )}
            className="h-7 flex-1 font-mono text-[11px]"
          />
          <Button
            type="button"
            size="sm"
            className="h-7 px-2 text-[11px]"
            onClick={() => {
              void handleSubmitCreate();
            }}
          >
            {formatFluentMessage(l10n, 'lanes-ws-create-confirm')}
          </Button>
        </div>
      )}

      {snap.lastActionError !== null && (
        <div className="flex shrink-0 items-center justify-between gap-1 border-b border-status-danger/30 bg-status-danger/10 px-2.5 py-1 text-[11px] text-status-danger">
          <span className="truncate">{snap.lastActionError}</span>
          <button
            type="button"
            onClick={() => filesStore.clearActionError()}
            className="shrink-0 underline cursor-pointer"
          >
            {formatFluentMessage(l10n, 'common-action-close')}
          </button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {snap.loadingTree ? (
          <div className="flex items-center justify-center gap-1.5 py-6 text-xs text-fg-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-ws-loading')}</span>
          </div>
        ) : tree.length === 0 ? (
          <p className="px-2 py-4 text-center text-xs text-fg-muted">
            {formatFluentMessage(l10n, 'lanes-ws-empty-tree')}
          </p>
        ) : (
          <div className="space-y-0.5">{tree.map((node) => renderNode(node, 0))}</div>
        )}
      </div>

      {diagnostics.length > 0 && (
        <div className="flex shrink-0 items-center gap-1.5 border-t border-border-subtle bg-status-warning/10 px-2.5 py-1.5 text-[11px] text-status-warning">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">
            {formatFluentMessage(l10n, 'lanes-ws-diagnostics-count', {
              count: diagnostics.length,
            })}
          </span>
        </div>
      )}
    </aside>
  );
}

export interface WorkspaceFileEditorPaneProps {
  readonly filesStore: WorkspaceFilesStore;
  readonly folded: FoldedLayerComposition;
  readonly projectId?: LayerId;
  readonly projectTitle: string;
  readonly onOpenFullFrontendPreview?: (surface: SandboxUiSurfaceDef) => void;
  readonly onReferenceInAiChat?: (mention: string) => void;
}

export function WorkspaceFileEditorPane({
  filesStore,
  folded,
  projectId,
  projectTitle,
  onOpenFullFrontendPreview,
  onReferenceInAiChat,
}: WorkspaceFileEditorPaneProps) {
  const { l10n } = useLocalization();
  const snap = useSyncExternalStore(
    filesStore.subscribe,
    filesStore.getSnapshot,
    filesStore.getSnapshot,
  );
  const [copiedKey, setCopiedKey] = useState<'root' | 'ui' | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);

  const openFile = snap.openFile;

  const fileDiagnostics = useMemo<readonly WorkspaceDiagnostic[]>(() => {
    if (openFile.kind === 'idle') {
      return [];
    }
    return (snap.unitSnapshot?.diagnostics ?? []).filter((d) => d.relPath === openFile.relPath);
  }, [snap.unitSnapshot, openFile]);

  const lineCount = useMemo(() => {
    if (openFile.kind !== 'text') {
      return 1;
    }
    return Math.max(1, openFile.draftContent.split('\n').length);
  }, [openFile]);

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Tab' && openFile.kind === 'text') {
      event.preventDefault();
      const el = event.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = `${openFile.draftContent.slice(0, start)}  ${openFile.draftContent.slice(end)}`;
      filesStore.updateDraftContent(next);
      requestAnimationFrame(() => {
        el.selectionStart = start + 2;
        el.selectionEnd = start + 2;
      });
    } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      void filesStore.flushOpenFileSave();
    }
  };

  const copyRelativePath = (kind: 'root' | 'ui', text: string): void => {
    if (typeof navigator !== 'undefined' && navigator.clipboard !== undefined) {
      void navigator.clipboard.writeText(text);
    }
    setCopiedKey(kind);
    setTimeout(() => {
      setCopiedKey((prev) => (prev === kind ? null : prev));
    }, 1600);
  };

  if (openFile.kind === 'idle') {
    return null;
  }

  const canShowSplitPreview =
    folded.sandboxUi !== undefined &&
    openFile.kind === 'text' &&
    (openFile.role === 'ui' || openFile.role === 'state' || openFile.role === 'manifest');

  return (
    <div
      data-workspace-file-editor-pane="true"
      data-workspace-open-path={openFile.relPath}
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface-panel shadow-xs"
    >
      {/* Top File Header Bar */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-surface-elevated/60 px-3">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-workspace-back-to-visual="true"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => {
              void filesStore.closeFile();
            }}
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-ws-back-to-visual-btn')}</span>
          </Button>

          <span className="text-border-strong" aria-hidden="true">
            |
          </span>

          <span className="truncate font-mono text-xs font-semibold text-fg-primary">
            {openFile.relPath}
          </span>

          {(openFile.kind === 'text' || openFile.kind === 'binary') && (
            <Badge variant="muted" className="shrink-0 font-mono text-[10px]">
              {openFile.role}
            </Badge>
          )}

          {openFile.kind === 'text' && (
            <Badge
              variant={
                openFile.saveStatus === 'error'
                  ? 'danger'
                  : openFile.saveStatus === 'saving'
                    ? 'accent'
                    : 'success'
              }
              data-workspace-file-save-status={openFile.saveStatus}
              className="shrink-0 text-[10px]"
            >
              {formatFluentMessage(
                l10n,
                openFile.saveStatus === 'error'
                  ? 'lanes-ws-save-error'
                  : openFile.saveStatus === 'saving'
                    ? 'lanes-ws-save-saving'
                    : 'lanes-ws-save-synced',
              )}
            </Badge>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {canShowSplitPreview && (
            <Button
              type="button"
              variant={snap.splitUiPreviewOpen ? 'secondary' : 'outline'}
              size="sm"
              data-workspace-toggle-split-preview="true"
              className="h-7 gap-1.5 px-2.5 text-xs"
              onClick={() => filesStore.setSplitUiPreviewOpen(!snap.splitUiPreviewOpen)}
            >
              <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-ws-split-preview-btn')}</span>
            </Button>
          )}

          {onReferenceInAiChat !== undefined && (
            <AiReferenceButton
              variant="labeled"
              mention={formatFileMention(openFile.relPath)}
              onReference={onReferenceInAiChat}
              className="h-7 px-2"
            />
          )}
        </div>
      </div>

      {/* File-level Diagnostics Banner */}
      {fileDiagnostics.length > 0 && (
        <div className="flex shrink-0 flex-col gap-1 border-b border-status-warning/40 bg-status-warning/10 px-3 py-1.5 text-xs text-status-warning">
          {fileDiagnostics.map((diag, idx) => (
            <div key={`${diag.code}-${idx}`} className="flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="font-mono text-[11px]">[{diag.code}]</span>
              <span>{diag.message}</span>
            </div>
          ))}
        </div>
      )}

      {openFile.kind === 'loading' && (
        <div className="flex flex-1 items-center justify-center gap-2 text-xs text-fg-muted">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-ws-loading')}</span>
        </div>
      )}

      {openFile.kind === 'error' && (
        <div className="flex flex-1 items-center justify-center p-6 text-xs text-status-danger">
          {openFile.message}
        </div>
      )}

      {openFile.kind === 'binary' && (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 overflow-y-auto bg-surface-canvas p-6">
          {openFile.mimeType.startsWith('image/') && (
            <div className="flex max-h-[60vh] max-w-full items-center justify-center overflow-hidden rounded-xl border border-border-subtle bg-surface-panel p-3 shadow-sm">
              <img
                src={resolveCasAssetUrl(openFile.assetUri)}
                alt={openFile.relPath}
                className="max-h-[54vh] max-w-full rounded-lg object-contain"
              />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-fg-secondary">
            <Badge variant="muted" className="font-mono text-[11px]">
              {openFile.mimeType}
            </Badge>
            <Badge variant="muted" className="font-mono text-[11px]">
              {formatByteSize(openFile.sizeBytes)}
            </Badge>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1.5 font-mono text-[11px]"
              onClick={() => copyRelativePath('root', `./${openFile.relPath}`)}
            >
              {copiedKey === 'root' ? (
                <Check className="h-3 w-3 text-status-success" aria-hidden="true" />
              ) : (
                <Copy className="h-3 w-3" aria-hidden="true" />
              )}
              <span>{`./${openFile.relPath}`}</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1.5 font-mono text-[11px]"
              onClick={() => copyRelativePath('ui', `../${openFile.relPath}`)}
            >
              {copiedKey === 'ui' ? (
                <Check className="h-3 w-3 text-status-success" aria-hidden="true" />
              ) : (
                <Copy className="h-3 w-3" aria-hidden="true" />
              )}
              <span>{`../${openFile.relPath}`}</span>
            </Button>
          </div>
        </div>
      )}

      {openFile.kind === 'text' && (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Monospace Line-Numbered Code Editor */}
          <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden bg-surface-canvas">
            <div
              ref={gutterRef}
              aria-hidden="true"
              className="w-12 shrink-0 select-none overflow-hidden border-r border-border-subtle bg-surface-panel/70 py-3 pr-2.5 text-right font-mono text-[11px] leading-5 text-fg-muted"
            >
              {Array.from({ length: lineCount }, (_, idx) => (
                <div key={idx + 1}>{idx + 1}</div>
              ))}
            </div>
            <textarea
              data-workspace-code-editor="true"
              spellCheck={false}
              value={openFile.draftContent}
              aria-label={formatFluentAttribute(l10n, 'lanes-ws-code-editor-aria', 'aria-label', {
                path: openFile.relPath,
              })}
              onChange={(e) => filesStore.updateDraftContent(e.target.value)}
              onKeyDown={handleTextareaKeyDown}
              onScroll={(e) => {
                if (gutterRef.current !== null) {
                  gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                }
              }}
              className="min-h-0 min-w-0 flex-1 resize-none overflow-auto bg-transparent p-3 font-mono text-xs leading-5 text-fg-primary outline-none"
            />
          </div>

          {/* Live Hot-Reloading Split Sandbox UI Preview */}
          {canShowSplitPreview && snap.splitUiPreviewOpen && folded.sandboxUi !== undefined && (
            <div
              data-workspace-split-ui-preview="true"
              className="flex min-h-0 w-[48%] shrink-0 flex-col border-l border-border-subtle bg-surface-canvas p-2"
            >
              <SandboxPreviewWorkbench
                surface={folded.sandboxUi}
                folded={folded}
                {...(projectId !== undefined ? { projectId } : {})}
                worldTitle={projectTitle}
                fullModal={true}
                {...(onOpenFullFrontendPreview !== undefined
                  ? { onExpandFullPreview: onOpenFullFrontendPreview }
                  : {})}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
