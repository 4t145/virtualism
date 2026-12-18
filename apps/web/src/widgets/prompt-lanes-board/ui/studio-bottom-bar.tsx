import { useLocalization } from '@fluent/react';
import type { WorkspaceGitStatusSnapshot } from '@virtualism/shared';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  FileCode2,
  FolderTree,
  GitBranch,
  Layers,
  Loader2,
  Sparkles,
} from 'lucide-react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { cn } from '../../../shared/ui.ts';
import type { AutoSaveStatus } from '../model/layer-algebra-store.ts';
import type { StudioViewMode } from '../model/workspace-files-store.ts';

export interface StudioBottomBarProps {
  readonly studioViewMode?: StudioViewMode;
  readonly stackWorkbenchOpen: boolean;
  readonly agenticTreeOpen?: boolean;
  readonly projectFileCount?: number;
  readonly studioAgentOpen: boolean;
  readonly studioAgentBusy?: boolean;
  readonly autoSaveStatus: AutoSaveStatus;
  readonly hasPendingDirty: boolean;
  readonly autoSaveError?: string;
  readonly gitStatus?: WorkspaceGitStatusSnapshot | null;
  readonly diagnosticCount?: number;
  readonly hasDiagnosticError?: boolean;
  readonly totalLayerCount: number;
  readonly estimatedPrefixTokens: number;
  readonly onToggleStackWorkbench: () => void;
  readonly onToggleAgenticTree?: () => void;
  readonly onToggleStudioAgent: () => void;
  readonly onRetryAutoSave: () => void;
  readonly onOpenWorkspaceGit?: () => void;
  readonly onOpenCompilePreview: () => void;
}

/**
 * Dedicated 3-zone 32px Studio bottom bar shared across Agentic View and IDE View:
 * - Left Dock (`data-bottom-dock-left`): structural panel dock switch
 * - Status Strip (`data-bottom-status-strip`): calm unified save, Git, and diagnostics telemetry
 * - Right Dock (`data-bottom-dock-right`): live AI status, context/compile preview trigger, and IDE AI dock switch
 */
export function StudioBottomBar({
  studioViewMode = 'engineering',
  stackWorkbenchOpen,
  agenticTreeOpen = true,
  projectFileCount,
  studioAgentOpen,
  studioAgentBusy = false,
  autoSaveStatus,
  hasPendingDirty,
  autoSaveError,
  gitStatus = null,
  diagnosticCount = 0,
  hasDiagnosticError = false,
  totalLayerCount,
  estimatedPrefixTokens,
  onToggleStackWorkbench,
  onToggleAgenticTree,
  onToggleStudioAgent,
  onRetryAutoSave,
  onOpenWorkspaceGit,
  onOpenCompilePreview,
}: StudioBottomBarProps) {
  const { l10n } = useLocalization();

  const hasLeftPanelToggle = studioViewMode !== 'agentic' || onToggleAgenticTree !== undefined;
  const compilePreviewLabel = formatFluentMessage(l10n, 'lanes-studio-compile-preview-btn');

  const effectiveAutoSave: AutoSaveStatus =
    autoSaveStatus === 'error'
      ? 'error'
      : autoSaveStatus === 'saving' || hasPendingDirty
        ? 'saving'
        : 'saved';

  return (
    <div
      role="toolbar"
      data-studio-bottom-bar="true"
      aria-label={formatFluentMessage(l10n, 'lanes-studio-bottom-bar-aria')}
      className="flex h-8 shrink-0 items-center justify-between gap-2 border-t border-border-subtle bg-surface-panel px-2.5 text-xs select-none"
    >
      {/* ① Left Dock Zone: Tactile structural panel switch */}
      {hasLeftPanelToggle && (
        <>
          <div data-bottom-dock-left="true" className="flex shrink-0 items-center gap-1">
            {studioViewMode === 'agentic' ? (
              <button
                type="button"
                data-toggle-agentic-tree="true"
                aria-pressed={agenticTreeOpen}
                aria-label={formatFluentAttribute(
                  l10n,
                  agenticTreeOpen
                    ? 'lanes-agentic-tree-collapse-btn'
                    : 'lanes-agentic-tree-expand-btn',
                  'aria-label',
                )}
                title={formatFluentAttribute(
                  l10n,
                  agenticTreeOpen
                    ? 'lanes-agentic-tree-collapse-btn'
                    : 'lanes-agentic-tree-expand-btn',
                  'title',
                )}
                onClick={onToggleAgenticTree}
                className={cn(
                  'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors cursor-pointer',
                  agenticTreeOpen
                    ? 'border-border-strong bg-surface-canvas text-fg-primary shadow-2xs'
                    : 'border-border-subtle/70 bg-transparent text-fg-secondary hover:border-border-subtle hover:bg-surface-elevated/70 hover:text-fg-primary',
                )}
              >
                <FolderTree className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-agentic-tree-heading')}</span>
                {projectFileCount !== undefined && projectFileCount > 0 && (
                  <span
                    data-bottom-file-count={projectFileCount}
                    aria-hidden="true"
                    className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-surface-elevated px-1 font-mono text-[10px] leading-none tabular-nums text-fg-muted"
                  >
                    {projectFileCount}
                  </span>
                )}
              </button>
            ) : (
              <button
                type="button"
                data-toggle-stack-workbench="true"
                aria-pressed={stackWorkbenchOpen}
                aria-label={formatFluentAttribute(l10n, 'lanes-studio-toggle-stack', 'aria-label')}
                title={formatFluentAttribute(l10n, 'lanes-studio-toggle-stack', 'title')}
                onClick={onToggleStackWorkbench}
                className={cn(
                  'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors cursor-pointer',
                  stackWorkbenchOpen
                    ? 'border-border-strong bg-surface-canvas text-fg-primary shadow-2xs'
                    : 'border-border-subtle/70 bg-transparent text-fg-secondary hover:border-border-subtle hover:bg-surface-elevated/70 hover:text-fg-primary',
                )}
              >
                <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-studio-toggle-stack')}</span>
              </button>
            )}
          </div>

          <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border-subtle" />
        </>
      )}

      {/* ② Status Telemetry Zone: Quiet unified save, Git branch, and conditional diagnostics */}
      <div data-bottom-status-strip="true" className="flex min-w-0 flex-1 items-center gap-1.5">
        {effectiveAutoSave === 'error' ? (
          <button
            type="button"
            data-studio-autosave-status="error"
            title={autoSaveError}
            onClick={onRetryAutoSave}
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-status-danger/50 bg-status-danger/10 px-2 text-[11px] font-medium text-status-danger transition-colors hover:bg-status-danger/20 cursor-pointer"
          >
            <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-autosave-error')}</span>
          </button>
        ) : effectiveAutoSave === 'saving' ? (
          <span
            data-studio-autosave-status="saving"
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] text-accent-primary"
          >
            <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-autosave-saving')}</span>
          </span>
        ) : (
          <span
            data-studio-autosave-status="saved"
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] text-fg-muted"
          >
            <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-autosave-saved')}</span>
          </span>
        )}

        {onOpenWorkspaceGit !== undefined && (
          <>
            <span aria-hidden="true" className="h-3 w-px shrink-0 bg-border-subtle/70" />

            <button
              type="button"
              data-open-workspace-git="true"
              aria-label={formatFluentAttribute(l10n, 'lanes-studio-git-btn', 'aria-label')}
              title={formatFluentAttribute(l10n, 'lanes-studio-git-btn', 'title')}
              onClick={onOpenWorkspaceGit}
              className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-[11px] text-fg-secondary transition-colors hover:bg-surface-elevated/70 hover:text-fg-primary cursor-pointer"
            >
              <GitBranch className="h-3 w-3 shrink-0 text-fg-muted" aria-hidden="true" />
              <span className="max-w-[120px] truncate">
                {gitStatus?.kind === 'ready'
                  ? (gitStatus.currentBranch ??
                    formatFluentMessage(l10n, 'lanes-studio-git-head-label'))
                  : formatFluentMessage(l10n, 'lanes-studio-git-btn')}
              </span>
              {gitStatus?.kind === 'ready' && gitStatus.changes.length > 0 && (
                <span
                  data-workspace-git-dirty-count={gitStatus.changes.length}
                  title={formatFluentMessage(l10n, 'lanes-studio-git-dirty-count-aria', {
                    count: gitStatus.changes.length,
                  })}
                  className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-status-warning/15 px-1 font-mono text-[10px] leading-none tabular-nums text-status-warning"
                >
                  {gitStatus.changes.length}
                </span>
              )}
            </button>
          </>
        )}

        {diagnosticCount > 0 && (
          <>
            <span aria-hidden="true" className="h-3 w-px shrink-0 bg-border-subtle/70" />

            <button
              type="button"
              data-bottom-diagnostics="true"
              data-diagnostic-severity={hasDiagnosticError ? 'error' : 'warning'}
              aria-label={formatFluentAttribute(
                l10n,
                'lanes-studio-bottom-diagnostics',
                'aria-label',
                { count: diagnosticCount },
              )}
              title={formatFluentAttribute(l10n, 'lanes-studio-bottom-diagnostics', 'title', {
                count: diagnosticCount,
              })}
              onClick={onOpenCompilePreview}
              className={cn(
                'inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium tabular-nums transition-colors cursor-pointer',
                hasDiagnosticError
                  ? 'text-status-danger hover:bg-status-danger/10'
                  : 'text-status-warning hover:bg-status-warning/10',
              )}
            >
              <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>
                {formatFluentMessage(l10n, 'lanes-studio-bottom-diagnostics', {
                  count: diagnosticCount,
                })}
              </span>
            </button>
          </>
        )}
      </div>

      {/* ③ Right Telemetry & AI Dock Zone */}
      <div data-bottom-dock-right="true" className="flex shrink-0 items-center gap-1.5">
        {studioViewMode === 'agentic' && studioAgentBusy && (
          <span
            role="status"
            aria-live="polite"
            data-bottom-agent-busy="true"
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] text-accent-primary"
          >
            <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-bottom-agent-busy')}</span>
          </span>
        )}

        <button
          type="button"
          data-bottom-compile-summary="true"
          aria-label={compilePreviewLabel}
          title={compilePreviewLabel}
          onClick={onOpenCompilePreview}
          className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 font-mono text-[11px] tabular-nums text-fg-muted transition-colors hover:bg-surface-elevated/70 hover:text-fg-primary cursor-pointer"
        >
          <FileCode2 className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>
            {studioViewMode === 'agentic'
              ? formatFluentMessage(l10n, 'lanes-studio-bottom-context-summary-agentic', {
                  tokens: estimatedPrefixTokens,
                })
              : formatFluentMessage(l10n, 'lanes-studio-bottom-compile-summary', {
                  layers: totalLayerCount,
                  tokens: estimatedPrefixTokens,
                })}
          </span>
        </button>

        {studioViewMode !== 'agentic' && (
          <>
            <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border-subtle" />

            <button
              type="button"
              data-toggle-studio-agent="true"
              data-studio-agent-busy={studioAgentBusy ? 'true' : 'false'}
              aria-pressed={studioAgentOpen}
              aria-label={formatFluentAttribute(l10n, 'lanes-studio-agent-toggle', 'aria-label')}
              title={formatFluentAttribute(l10n, 'lanes-studio-agent-toggle', 'title')}
              onClick={onToggleStudioAgent}
              className={cn(
                'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors cursor-pointer',
                studioAgentBusy
                  ? 'border-accent-primary/50 bg-accent-primary/10 text-fg-primary shadow-2xs'
                  : studioAgentOpen
                    ? 'border-border-strong bg-surface-canvas text-fg-primary shadow-2xs'
                    : 'border-border-subtle/70 bg-transparent text-fg-secondary hover:border-border-subtle hover:bg-surface-elevated/70 hover:text-fg-primary',
              )}
            >
              {studioAgentBusy ? (
                <Loader2
                  className="h-3.5 w-3.5 shrink-0 animate-spin text-accent-primary"
                  aria-hidden="true"
                />
              ) : (
                <Sparkles
                  className={cn(
                    'h-3.5 w-3.5 shrink-0',
                    studioAgentOpen ? 'text-accent-primary' : 'text-fg-secondary',
                  )}
                  aria-hidden="true"
                />
              )}
              <span>{formatFluentMessage(l10n, 'lanes-studio-agent-toggle')}</span>
              {studioAgentBusy && (
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent-primary animate-pulse"
                />
              )}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
