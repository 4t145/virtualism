import { useLocalization } from '@fluent/react';
import {
  AlertCircle,
  Check,
  FolderKanban,
  FolderTree,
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
  readonly explorerOpen: boolean;
  readonly stackWorkbenchOpen: boolean;
  readonly agenticTreeOpen?: boolean;
  readonly studioAgentOpen: boolean;
  readonly studioAgentBusy?: boolean;
  readonly autoSaveStatus: AutoSaveStatus;
  readonly hasPendingDirty: boolean;
  readonly autoSaveError?: string;
  readonly totalLayerCount: number;
  readonly estimatedPrefixTokens: number;
  readonly onToggleExplorer: () => void;
  readonly onToggleStackWorkbench: () => void;
  readonly onToggleAgenticTree?: () => void;
  readonly onToggleStudioAgent: () => void;
  readonly onRetryAutoSave: () => void;
  readonly onOpenCompilePreview: () => void;
}

/**
 * Dedicated 32px Studio bottom function bar shared across Agentic View and IDE View,
 * housing panel visibility switches alongside live auto-save and prefix token telemetry.
 */
export function StudioBottomBar({
  studioViewMode = 'engineering',
  explorerOpen,
  stackWorkbenchOpen,
  agenticTreeOpen = true,
  studioAgentOpen,
  studioAgentBusy = false,
  autoSaveStatus,
  hasPendingDirty,
  autoSaveError,
  totalLayerCount,
  estimatedPrefixTokens,
  onToggleExplorer,
  onToggleStackWorkbench,
  onToggleAgenticTree,
  onToggleStudioAgent,
  onRetryAutoSave,
  onOpenCompilePreview,
}: StudioBottomBarProps) {
  const { l10n } = useLocalization();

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
      className="flex h-8 shrink-0 items-center justify-between gap-2 border-t border-border-subtle bg-surface-panel px-3 text-xs select-none"
    >
      {/* Left Cluster: Popup catalog & view-specific structure toggles + live auto-save telemetry */}
      <div className="flex min-w-0 items-center gap-1.5">
        <button
          type="button"
          data-toggle-studio-explorer="true"
          aria-pressed={explorerOpen}
          aria-label={formatFluentAttribute(l10n, 'lanes-catalog-popup-btn', 'aria-label')}
          title={formatFluentAttribute(l10n, 'lanes-catalog-popup-btn', 'title')}
          onClick={onToggleExplorer}
          className={cn(
            'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors cursor-pointer',
            explorerOpen
              ? 'border-border-strong bg-surface-canvas text-fg-primary shadow-2xs'
              : 'border-transparent text-fg-secondary hover:bg-surface-elevated/70 hover:text-fg-primary',
          )}
        >
          <FolderKanban className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-catalog-popup-btn')}</span>
        </button>

        {studioViewMode === 'agentic' ? (
          onToggleAgenticTree !== undefined && (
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
                  : 'border-transparent text-fg-secondary hover:bg-surface-elevated/70 hover:text-fg-primary',
              )}
            >
              <FolderTree className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-agentic-tree-heading')}</span>
            </button>
          )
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
                : 'border-transparent text-fg-secondary hover:bg-surface-elevated/70 hover:text-fg-primary',
            )}
          >
            <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-toggle-stack')}</span>
          </button>
        )}

        <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border-subtle" />

        {effectiveAutoSave === 'error' ? (
          <button
            type="button"
            data-studio-autosave-status="error"
            title={autoSaveError}
            onClick={onRetryAutoSave}
            className="inline-flex h-6 items-center gap-1 rounded-md border border-status-danger/50 bg-status-danger/10 px-2 text-[11px] font-medium text-status-danger transition-colors hover:bg-status-danger/20 cursor-pointer"
          >
            <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-autosave-error')}</span>
          </button>
        ) : effectiveAutoSave === 'saving' ? (
          <span
            data-studio-autosave-status="saving"
            className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] text-fg-secondary"
          >
            <Loader2
              className="h-3 w-3 shrink-0 animate-spin text-accent-primary"
              aria-hidden="true"
            />
            <span>{formatFluentMessage(l10n, 'lanes-studio-autosave-saving')}</span>
          </span>
        ) : (
          <span
            data-studio-autosave-status="saved"
            className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] text-status-success"
          >
            <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-autosave-saved')}</span>
          </span>
        )}
      </div>

      {/* Right Cluster: Layer & Prefix Token summary + Right AI Copilot sidebar switch */}
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          data-bottom-compile-summary="true"
          title={formatFluentMessage(l10n, 'lanes-studio-compile-preview-btn')}
          onClick={onOpenCompilePreview}
          className="inline-flex h-6 shrink-0 items-center rounded-md px-2 font-mono text-[11px] text-fg-muted transition-colors hover:bg-surface-elevated/70 hover:text-fg-primary cursor-pointer"
        >
          <span>
            {formatFluentMessage(l10n, 'lanes-studio-bottom-compile-summary', {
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
                    : 'border-transparent text-fg-secondary hover:bg-surface-elevated/70 hover:text-fg-primary',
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
