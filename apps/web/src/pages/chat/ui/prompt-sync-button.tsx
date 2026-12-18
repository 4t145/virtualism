import { useLocalization } from '@fluent/react';
import type { VirtualismRpcResponse } from '@virtualism/shared';
import { Check, RefreshCw } from 'lucide-react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Button, cn } from '../../../shared/ui.ts';

export type ScenarioSyncStatusSnapshot = VirtualismRpcResponse<'sessions/getScenarioSyncStatus'>;

export interface PromptSyncButtonProps {
  readonly status: Readonly<ScenarioSyncStatusSnapshot> | null;
  readonly syncing: boolean;
  readonly justSynced: boolean;
  readonly disabled: boolean;
  readonly isStreaming?: boolean;
  readonly immersive?: boolean;
  readonly onSync: () => void;
}

/**
 * Prompt & Scenario Version Sync control for the conversation header and immersive floating bar.
 * Surfaces a warning pill when the workspace project has drifted ahead of the active session,
 * brief checkmark feedback right after syncing, and either a subtle ghost action in the header
 * or nothing (except while actively syncing) in immersive fullscreen when up to date.
 */
export function PromptSyncButton({
  status,
  syncing,
  justSynced,
  disabled,
  isStreaming = false,
  immersive = false,
  onSync,
}: PromptSyncButtonProps) {
  const { l10n } = useLocalization();

  if (status === null || !status.canSync) {
    return null;
  }

  const isDisabled = disabled || syncing;

  if (status.isOutdated) {
    const tooltipKey = disabled
      ? 'chat-prompt-sync-streaming-disabled'
      : isStreaming
        ? 'chat-prompt-sync-streaming-tip'
        : 'chat-prompt-sync-outdated-tip';
    const labelKey = syncing ? 'chat-prompt-sync-updating' : 'chat-prompt-sync-update';
    return (
      <Button
        variant="outline"
        size="sm"
        data-sync-scenario-prompt="true"
        data-sync-outdated="true"
        data-sync-state={syncing ? 'syncing' : 'outdated'}
        disabled={isDisabled}
        aria-label={formatFluentAttribute(l10n, tooltipKey, 'aria-label')}
        title={formatFluentAttribute(l10n, tooltipKey, 'title')}
        className={
          immersive
            ? 'h-7 gap-1.5 rounded-full border-status-warning/60 bg-surface-panel/90 px-2.5 text-[11px] font-medium text-status-warning shadow-md backdrop-blur-xs hover:bg-status-warning/20 hover:text-status-warning'
            : 'h-8 rounded-full border-status-warning/50 bg-status-warning/15 px-2.5 text-xs font-medium text-status-warning hover:bg-status-warning/25 hover:text-status-warning'
        }
        onClick={onSync}
      >
        <RefreshCw
          className={cn('h-3.5 w-3.5 shrink-0', syncing && 'animate-spin')}
          aria-hidden="true"
        />
        <span>{formatFluentMessage(l10n, labelKey)}</span>
      </Button>
    );
  }

  if (justSynced) {
    return (
      <Button
        variant="outline"
        size="sm"
        data-sync-scenario-prompt="true"
        data-sync-outdated="false"
        data-sync-state="synced"
        disabled={isDisabled}
        aria-label={formatFluentAttribute(l10n, 'chat-prompt-sync-synced-tip', 'aria-label')}
        title={formatFluentAttribute(l10n, 'chat-prompt-sync-synced-tip', 'title')}
        className={
          immersive
            ? 'h-7 gap-1.5 rounded-full border-status-success/50 bg-surface-panel/90 px-2.5 text-[11px] font-medium text-status-success shadow-md backdrop-blur-xs hover:bg-status-success/20 hover:text-status-success'
            : 'h-8 rounded-full border-status-success/40 bg-status-success/15 px-2.5 text-xs font-medium text-status-success hover:bg-status-success/20 hover:text-status-success'
        }
        onClick={onSync}
      >
        <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{formatFluentMessage(l10n, 'chat-prompt-sync-synced')}</span>
      </Button>
    );
  }

  const currentTipKey = disabled
    ? 'chat-prompt-sync-streaming-disabled'
    : isStreaming
      ? 'chat-prompt-sync-streaming-tip'
      : 'chat-prompt-sync-current-tip';

  if (immersive) {
    if (!syncing) {
      return null;
    }
    return (
      <Button
        variant="outline"
        size="sm"
        data-sync-scenario-prompt="true"
        data-sync-outdated="false"
        data-sync-state="syncing"
        disabled={isDisabled}
        aria-label={formatFluentAttribute(l10n, currentTipKey, 'aria-label')}
        title={formatFluentAttribute(l10n, currentTipKey, 'title')}
        className="h-7 gap-1.5 rounded-full border-border-strong bg-surface-panel/90 px-2.5 text-[11px] font-medium text-fg-primary shadow-md backdrop-blur-xs"
        onClick={onSync}
      >
        <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
        <span>{formatFluentMessage(l10n, 'chat-prompt-sync-updating')}</span>
      </Button>
    );
  }

  return (
    <Button
      variant="ghost"
      size="icon"
      data-sync-scenario-prompt="true"
      data-sync-outdated="false"
      data-sync-state={syncing ? 'syncing' : 'current'}
      disabled={isDisabled}
      aria-label={formatFluentAttribute(l10n, currentTipKey, 'aria-label')}
      title={formatFluentAttribute(l10n, currentTipKey, 'title')}
      className="h-8 w-8 shrink-0 text-fg-muted hover:text-fg-primary"
      onClick={onSync}
    >
      <RefreshCw className={cn('h-3.5 w-3.5', syncing && 'animate-spin')} aria-hidden="true" />
    </Button>
  );
}
