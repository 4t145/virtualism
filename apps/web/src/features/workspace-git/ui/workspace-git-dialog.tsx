import { type ReactLocalization, useLocalization } from '@fluent/react';
import {
  assertNever,
  DEFAULT_WORKSPACE_GIT_REMOTE_NAME,
  type WorkspaceGitCommitSummary,
  type WorkspaceGitFileStatus,
  type WorkspaceGitSnapshotKind,
  type WorkspaceGitStatusSnapshot,
} from '@virtualism/shared';
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  CheckCircle2,
  Copy,
  FileDiff,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  History,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  type BadgeProps,
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
} from '../../../shared/ui.ts';
import type { WorkspaceGitNotice, WorkspaceGitStore } from '../model/workspace-git-store.ts';
import { WorkspaceGitDiffView } from './workspace-git-diff-view.tsx';

type DialogTab = 'timeline' | 'advanced';

export interface WorkspaceGitDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly store: WorkspaceGitStore;
  readonly projectTitle?: string;
}

function resolveSnapshotBadgeMeta(kind: WorkspaceGitSnapshotKind): {
  readonly l10nKey: string;
  readonly variant: NonNullable<BadgeProps['variant']>;
} {
  switch (kind) {
    case 'manual':
      return { l10nKey: 'workspace-git-kind-manual', variant: 'default' };
    case 'ai-turn':
      return { l10nKey: 'workspace-git-kind-ai-turn', variant: 'accent' };
    case 'pre-ai':
      return { l10nKey: 'workspace-git-kind-pre-ai', variant: 'muted' };
    case 'pre-restore':
      return { l10nKey: 'workspace-git-kind-pre-restore', variant: 'muted' };
    case 'pre-switch':
      return { l10nKey: 'workspace-git-kind-pre-switch', variant: 'muted' };
    case 'restore':
      return { l10nKey: 'workspace-git-kind-restore', variant: 'warning' };
    case 'init':
      return { l10nKey: 'workspace-git-kind-init', variant: 'success' };
    default:
      return assertNever(kind);
  }
}

function resolveChangeStatusMeta(status: WorkspaceGitFileStatus): {
  readonly l10nKey: string;
  readonly variant: NonNullable<BadgeProps['variant']>;
} {
  switch (status) {
    case 'added':
      return { l10nKey: 'workspace-git-file-status-added', variant: 'success' };
    case 'modified':
      return { l10nKey: 'workspace-git-file-status-modified', variant: 'accent' };
    case 'deleted':
      return { l10nKey: 'workspace-git-file-status-deleted', variant: 'danger' };
    case 'renamed':
      return { l10nKey: 'workspace-git-file-status-renamed', variant: 'warning' };
    case 'untracked':
      return { l10nKey: 'workspace-git-file-status-untracked', variant: 'success' };
    default:
      return assertNever(status);
  }
}

function formatGitNotice(l10n: ReactLocalization, notice: WorkspaceGitNotice): string {
  switch (notice.kind) {
    case 'initialized':
      return formatFluentMessage(l10n, 'workspace-git-notice-initialized');
    case 'committed':
      return notice.shortSha !== undefined
        ? formatFluentMessage(l10n, 'workspace-git-notice-committed', { sha: notice.shortSha })
        : formatFluentMessage(l10n, 'workspace-git-notice-committed-generic');
    case 'nothing-to-commit':
      return formatFluentMessage(l10n, 'workspace-git-notice-nothing-to-commit');
    case 'restored':
      return formatFluentMessage(l10n, 'workspace-git-notice-restored', { sha: notice.targetSha });
    case 'discarded':
      return formatFluentMessage(l10n, 'workspace-git-notice-discarded');
    case 'branch-switched':
      return formatFluentMessage(
        l10n,
        notice.created
          ? 'workspace-git-notice-branch-created'
          : 'workspace-git-notice-branch-switched',
        { branch: notice.branch },
      );
    case 'remote-saved':
      return formatFluentMessage(l10n, 'workspace-git-notice-remote-saved');
    case 'remote-cleared':
      return formatFluentMessage(l10n, 'workspace-git-notice-remote-cleared');
    case 'pulled':
      return formatFluentMessage(l10n, 'workspace-git-notice-pulled');
    case 'pushed':
      return formatFluentMessage(l10n, 'workspace-git-notice-pushed');
    default:
      return assertNever(notice);
  }
}

function formatCommitTimestamp(timestampMs: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestampMs));
  } catch {
    return new Date(timestampMs).toISOString();
  }
}

function findOriginRemoteUrl(status: WorkspaceGitStatusSnapshot | null): string {
  if (status === null || status.kind !== 'ready') {
    return '';
  }
  const origin = status.remotes.find((r) => r.name === DEFAULT_WORKSPACE_GIT_REMOTE_NAME);
  return origin?.fetchUrl ?? '';
}

export function WorkspaceGitDialog({
  open,
  onOpenChange,
  store,
  projectTitle,
}: WorkspaceGitDialogProps) {
  const { l10n } = useLocalization();
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  const [activeTab, setActiveTab] = useState<DialogTab>('timeline');
  const [commitMessage, setCommitMessage] = useState('');
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');
  const [remoteUrlInput, setRemoteUrlInput] = useState(() => findOriginRemoteUrl(snapshot.status));
  const [copiedPath, setCopiedPath] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const originUrl = useMemo(() => findOriginRemoteUrl(snapshot.status), [snapshot.status]);
  const targetKey =
    snapshot.target !== null ? `${snapshot.target.scope}:${snapshot.target.ownerId}` : 'none';

  useEffect(() => {
    setRemoteUrlInput(originUrl);
  }, [originUrl, targetKey]);

  useEffect(() => {
    if (!open) {
      setConfirmingDiscard(false);
      return undefined;
    }
    const controller = new AbortController();
    void store.refreshStatus(controller.signal);
    return () => {
      controller.abort();
    };
  }, [open, store]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  const handleCopyPath = useCallback((dirPath: string): void => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText !== undefined) {
      void navigator.clipboard.writeText(dirPath).catch(() => undefined);
    }
    setCopiedPath(true);
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      setCopiedPath(false);
      copyTimerRef.current = null;
    }, 1800);
  }, []);

  const isBusy = snapshot.busyAction !== 'idle';

  const handleCommit = async (): Promise<void> => {
    const trimmed = commitMessage.trim();
    const effectiveMessage =
      trimmed.length > 0
        ? trimmed
        : formatFluentMessage(l10n, 'workspace-git-default-commit-message');
    const ok = await store.commitSnapshot(effectiveMessage);
    if (ok) {
      setCommitMessage('');
      setConfirmingDiscard(false);
    }
  };

  const handleDiscardConfirm = async (): Promise<void> => {
    const ok = await store.discardWorkingChanges();
    if (ok) {
      setConfirmingDiscard(false);
    }
  };

  const handleCreateBranch = async (): Promise<void> => {
    const trimmed = newBranchName.trim();
    if (trimmed.length === 0) {
      return;
    }
    const ok = await store.switchOrCreateBranch(trimmed, { create: true });
    if (ok) {
      setNewBranchName('');
    }
  };

  const handleSaveRemote = async (): Promise<void> => {
    const trimmed = remoteUrlInput.trim();
    await store.saveRemoteUrl(trimmed.length > 0 ? trimmed : null);
  };

  const renderLocalDirRow = (unitDir: string) => (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-canvas px-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <FolderOpen className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
        <div className="min-w-0">
          <div className="text-[11px] font-medium text-fg-secondary">
            {formatFluentMessage(l10n, 'workspace-git-local-dir-label')}
          </div>
          <div
            data-git-unit-dir="true"
            title={unitDir}
            className="truncate font-mono text-xs text-fg-primary"
          >
            {unitDir}
          </div>
        </div>
      </div>

      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7 shrink-0 gap-1.5 text-xs"
        data-git-copy-dir="true"
        aria-label={formatFluentAttribute(l10n, 'workspace-git-copy-dir-btn', 'aria-label')}
        title={formatFluentAttribute(l10n, 'workspace-git-copy-dir-btn', 'title')}
        onClick={() => handleCopyPath(unitDir)}
      >
        {copiedPath ? (
          <Check className="h-3.5 w-3.5 text-status-success" aria-hidden="true" />
        ) : (
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        <span>
          {formatFluentMessage(
            l10n,
            copiedPath ? 'workspace-git-copied-dir-btn' : 'workspace-git-copy-dir-btn',
          )}
        </span>
      </Button>
    </div>
  );

  const renderCommitRow = (commit: WorkspaceGitCommitSummary, headSha: string | null) => {
    const badgeMeta = resolveSnapshotBadgeMeta(commit.snapshotKind);
    const isHead = headSha !== null && commit.sha === headSha;
    const canUndoAiTurn = commit.snapshotKind === 'ai-turn' && commit.preTurnBaseSha !== undefined;

    return (
      <div
        key={commit.sha}
        data-git-commit-row={commit.sha}
        className={cn(
          'rounded-xl border px-3 py-2.5 transition-colors',
          isHead
            ? 'border-accent-primary/40 bg-accent-primary/5'
            : 'border-border-subtle bg-surface-canvas',
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge
                variant={badgeMeta.variant}
                data-git-snapshot-kind={commit.snapshotKind}
                className="px-1.5 py-0 text-[10px]"
              >
                {formatFluentMessage(l10n, badgeMeta.l10nKey)}
              </Badge>
              {isHead && (
                <Badge
                  variant="success"
                  data-git-head-badge="true"
                  className="px-1.5 py-0 text-[10px]"
                >
                  {formatFluentMessage(l10n, 'workspace-git-head-badge')}
                </Badge>
              )}
              <span className="rounded bg-surface-panel px-1.5 py-0.5 font-mono text-[10px] text-fg-muted ring-1 ring-inset ring-border-subtle">
                {commit.shortSha}
              </span>
              <span className="text-[11px] text-fg-muted">
                {formatCommitTimestamp(commit.committedAtMs)}
              </span>
            </div>

            <p className="break-words text-xs font-medium text-fg-primary">{commit.subject}</p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              disabled={isBusy}
              data-git-view-commit-diff={commit.sha}
              onClick={() => {
                void store.inspectCommitDiff(commit.sha);
              }}
            >
              <FileDiff className="h-3 w-3" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'workspace-git-view-commit-diff-btn')}</span>
            </Button>

            {canUndoAiTurn && commit.preTurnBaseSha !== undefined && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="h-7 gap-1 px-2 text-xs"
                disabled={isBusy}
                data-git-undo-ai-commit={commit.sha}
                onClick={() => {
                  const baseSha = commit.preTurnBaseSha;
                  if (baseSha !== undefined) {
                    void store.restoreToCommit(baseSha);
                  }
                }}
              >
                <Undo2 className="h-3 w-3 text-accent-primary" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'workspace-git-undo-ai-commit-btn')}</span>
              </Button>
            )}

            {!isHead && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="h-7 gap-1 px-2 text-xs"
                disabled={isBusy}
                data-git-restore-commit={commit.sha}
                onClick={() => {
                  void store.restoreToCommit(commit.sha);
                }}
              >
                {snapshot.busyAction === 'restore' ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : (
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                )}
                <span>{formatFluentMessage(l10n, 'workspace-git-restore-commit-btn')}</span>
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderBody = () => {
    const { status, loadingStatus } = snapshot;

    if (status === null && loadingStatus) {
      return (
        <div className="flex items-center justify-center gap-2 py-12 text-xs text-fg-secondary">
          <Loader2 className="h-4 w-4 animate-spin text-accent-primary" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'workspace-git-loading-status')}</span>
        </div>
      );
    }

    if (status === null) {
      return (
        <div className="space-y-3 rounded-xl border border-border-subtle bg-surface-panel p-4">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-fg-primary">
              {formatFluentMessage(l10n, 'workspace-git-status-unavailable-title')}
            </h3>
            <p className="text-xs leading-relaxed text-fg-secondary">
              {formatFluentMessage(l10n, 'workspace-git-status-unavailable-desc')}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-git-retry-btn="true"
            onClick={() => {
              void store.refreshStatus();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'workspace-git-retry-btn')}</span>
          </Button>
        </div>
      );
    }

    if (status.kind === 'git-unavailable') {
      return (
        <div
          data-git-state="git-unavailable"
          className="space-y-4 rounded-xl border border-border-subtle bg-surface-panel p-4"
        >
          <div className="flex items-start gap-3">
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-status-warning"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1 space-y-1.5">
              <h3 className="text-sm font-semibold text-fg-primary">
                {formatFluentMessage(l10n, 'workspace-git-unavailable-title')}
              </h3>
              <p className="text-xs leading-relaxed text-fg-secondary">
                {formatFluentMessage(l10n, 'workspace-git-unavailable-desc')}
              </p>
              <p className="text-xs leading-relaxed text-fg-muted">
                {formatFluentMessage(l10n, 'workspace-git-unavailable-install-hint')}
              </p>
            </div>
          </div>

          <div className="space-y-1 rounded-lg border border-border-subtle bg-surface-canvas px-3 py-2">
            <div className="text-[11px] font-medium text-fg-muted">
              {formatFluentMessage(l10n, 'workspace-git-unavailable-reason-label')}
            </div>
            <div className="break-words font-mono text-xs text-fg-secondary">{status.reason}</div>
          </div>

          {renderLocalDirRow(status.unitDir)}

          <div className="flex justify-end">
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={loadingStatus}
              data-git-retry-btn="true"
              onClick={() => {
                void store.refreshStatus();
              }}
            >
              {loadingStatus ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{formatFluentMessage(l10n, 'workspace-git-retry-btn')}</span>
            </Button>
          </div>
        </div>
      );
    }

    if (status.kind === 'uninitialized') {
      return (
        <div
          data-git-state="uninitialized"
          className="space-y-4 rounded-xl border border-border-subtle bg-surface-panel p-5"
        >
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 shrink-0 text-accent-primary" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-fg-primary">
                {formatFluentMessage(l10n, 'workspace-git-uninit-title')}
              </h3>
            </div>
            <p className="text-xs leading-relaxed text-fg-secondary">
              {formatFluentMessage(l10n, 'workspace-git-uninit-desc')}
            </p>
          </div>

          <ul className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas p-3 text-xs text-fg-primary">
            <li className="flex items-start gap-2">
              <Save
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-primary"
                aria-hidden="true"
              />
              <span>{formatFluentMessage(l10n, 'workspace-git-uninit-benefit-milestones')}</span>
            </li>
            <li className="flex items-start gap-2">
              <FileDiff
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-primary"
                aria-hidden="true"
              />
              <span>{formatFluentMessage(l10n, 'workspace-git-uninit-benefit-diff')}</span>
            </li>
            <li className="flex items-start gap-2">
              <RotateCcw
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-primary"
                aria-hidden="true"
              />
              <span>{formatFluentMessage(l10n, 'workspace-git-uninit-benefit-rollback')}</span>
            </li>
            <li className="flex items-start gap-2">
              <Sparkles
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-primary"
                aria-hidden="true"
              />
              <span>{formatFluentMessage(l10n, 'workspace-git-uninit-benefit-ai-guard')}</span>
            </li>
          </ul>

          {renderLocalDirRow(status.unitDir)}

          <div className="flex justify-end">
            <Button
              type="button"
              variant="default"
              size="default"
              disabled={isBusy}
              data-git-init-btn="true"
              onClick={() => {
                void store.initRepo();
              }}
            >
              {snapshot.busyAction === 'init' ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              )}
              <span>
                {formatFluentMessage(
                  l10n,
                  snapshot.busyAction === 'init'
                    ? 'workspace-git-init-busy'
                    : 'workspace-git-init-btn',
                )}
              </span>
            </Button>
          </div>
        </div>
      );
    }

    // status.kind === 'ready'
    return (
      <div data-git-state="ready" className="space-y-4">
        {/* Dual-layer tab bar: Creator Timeline vs Branches & Remote Git */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label={formatFluentMessage(l10n, 'workspace-git-tabs-aria')}
            className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface-panel p-1"
          >
            <button
              type="button"
              role="tab"
              data-git-tab="timeline"
              aria-selected={activeTab === 'timeline'}
              onClick={() => setActiveTab('timeline')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                activeTab === 'timeline'
                  ? 'bg-surface-canvas text-fg-primary shadow-2xs ring-1 ring-inset ring-border-subtle'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'workspace-git-tab-timeline')}</span>
            </button>

            <button
              type="button"
              role="tab"
              data-git-tab="advanced"
              aria-selected={activeTab === 'advanced'}
              onClick={() => setActiveTab('advanced')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                activeTab === 'advanced'
                  ? 'bg-surface-canvas text-fg-primary shadow-2xs ring-1 ring-inset ring-border-subtle'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'workspace-git-tab-advanced')}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {status.detached ? (
              <Badge variant="warning" className="text-[11px]">
                {formatFluentMessage(l10n, 'workspace-git-detached-head-badge')}
              </Badge>
            ) : status.currentBranch !== null ? (
              <Badge variant="muted" className="gap-1 font-mono text-[11px]">
                <GitBranch className="h-3 w-3" aria-hidden="true" />
                <span>{status.currentBranch}</span>
              </Badge>
            ) : null}

            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              disabled={loadingStatus || isBusy}
              aria-label={formatFluentAttribute(l10n, 'workspace-git-refresh-btn', 'aria-label')}
              title={formatFluentAttribute(l10n, 'workspace-git-refresh-btn', 'title')}
              onClick={() => {
                void store.refreshStatus();
              }}
            >
              <RefreshCw
                className={cn('h-3.5 w-3.5', loadingStatus && 'animate-spin')}
                aria-hidden="true"
              />
            </Button>
          </div>
        </div>

        {activeTab === 'timeline' ? (
          <div data-git-panel="timeline" className="space-y-4">
            {/* 1. Working Tree Card */}
            <section
              data-git-working-tree-card="true"
              className="space-y-3 rounded-xl border border-border-subtle bg-surface-panel p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-fg-primary">
                  {formatFluentMessage(l10n, 'workspace-git-working-tree-title')}
                </h3>
                {status.dirty && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 gap-1.5 text-xs"
                      disabled={isBusy}
                      data-git-view-working-diff="true"
                      onClick={() => {
                        void store.inspectWorkingDiff();
                      }}
                    >
                      <FileDiff className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {formatFluentMessage(l10n, 'workspace-git-view-working-diff-btn')}
                      </span>
                    </Button>

                    {!confirmingDiscard && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1.5 text-xs text-status-danger hover:bg-status-danger/10 hover:text-status-danger"
                        disabled={isBusy}
                        data-git-discard-trigger="true"
                        onClick={() => setConfirmingDiscard(true)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {formatFluentMessage(l10n, 'workspace-git-discard-trigger-btn')}
                        </span>
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {status.dirty ? (
                <>
                  <p className="text-xs text-fg-secondary">
                    {formatFluentMessage(l10n, 'workspace-git-working-dirty-summary', {
                      count: status.changes.length,
                    })}
                  </p>

                  {status.changes.length > 0 && (
                    <div className="max-h-32 space-y-1 overflow-y-auto rounded-lg border border-border-subtle bg-surface-canvas p-2">
                      {status.changes.map((change) => {
                        const meta = resolveChangeStatusMeta(change.status);
                        return (
                          <div
                            key={`${change.oldPath ?? ''}:${change.path}`}
                            className="flex items-center gap-2 text-xs"
                          >
                            <Badge variant={meta.variant} className="px-1.5 py-0 text-[10px]">
                              {formatFluentMessage(l10n, meta.l10nKey)}
                            </Badge>
                            <span className="truncate font-mono text-[11px] text-fg-primary">
                              {change.oldPath !== undefined
                                ? `${change.oldPath} → ${change.path}`
                                : change.path}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {confirmingDiscard && (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2 text-xs text-status-danger"
                    >
                      <span>
                        {formatFluentMessage(l10n, 'workspace-git-discard-confirm-prompt')}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          disabled={isBusy}
                          onClick={() => setConfirmingDiscard(false)}
                        >
                          {formatFluentMessage(l10n, 'common-action-cancel')}
                        </Button>
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          className="h-7 px-2.5 text-xs"
                          disabled={isBusy}
                          data-git-discard-confirm="true"
                          onClick={() => {
                            void handleDiscardConfirm();
                          }}
                        >
                          {snapshot.busyAction === 'discard' ? (
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                          ) : null}
                          <span>
                            {formatFluentMessage(
                              l10n,
                              snapshot.busyAction === 'discard'
                                ? 'workspace-git-discard-busy'
                                : 'workspace-git-discard-confirm-btn',
                            )}
                          </span>
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <Input
                      value={commitMessage}
                      disabled={isBusy}
                      data-git-commit-input="true"
                      placeholder={formatFluentAttribute(
                        l10n,
                        'workspace-git-commit-input',
                        'placeholder',
                      )}
                      aria-label={formatFluentAttribute(
                        l10n,
                        'workspace-git-commit-input',
                        'aria-label',
                      )}
                      className="h-8 text-xs"
                      onChange={(event) => setCommitMessage(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !isBusy) {
                          event.preventDefault();
                          void handleCommit();
                        }
                      }}
                    />
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      className="h-8 shrink-0 gap-1.5 px-3 text-xs"
                      disabled={isBusy}
                      data-git-commit-btn="true"
                      onClick={() => {
                        void handleCommit();
                      }}
                    >
                      {snapshot.busyAction === 'commit' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Save className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {formatFluentMessage(
                          l10n,
                          snapshot.busyAction === 'commit'
                            ? 'workspace-git-commit-busy'
                            : 'workspace-git-commit-btn',
                        )}
                      </span>
                    </Button>
                  </div>
                </>
              ) : (
                <div
                  data-git-working-clean="true"
                  className="flex items-center gap-2 text-xs text-status-success"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'workspace-git-working-clean')}</span>
                </div>
              )}
            </section>

            {/* 2. Expandable Diff Inspector */}
            <WorkspaceGitDiffView diffView={snapshot.diffView} onClose={() => store.closeDiff()} />

            {/* 3. Commit History Timeline */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <GitCommitHorizontal className="h-4 w-4 text-accent-primary" aria-hidden="true" />
                  <h3 className="text-xs font-semibold text-fg-primary">
                    {formatFluentMessage(l10n, 'workspace-git-history-title')}
                  </h3>
                </div>
                <span className="text-[11px] text-fg-muted">
                  {formatFluentMessage(l10n, 'workspace-git-history-count', {
                    count: status.recentCommits.length,
                  })}
                </span>
              </div>

              {status.recentCommits.length === 0 ? (
                <p className="rounded-xl border border-border-subtle bg-surface-panel px-3 py-4 text-center text-xs text-fg-muted">
                  {formatFluentMessage(l10n, 'workspace-git-history-empty')}
                </p>
              ) : (
                <div className="space-y-2">
                  {status.recentCommits.map((commit) => renderCommitRow(commit, status.headSha))}
                </div>
              )}
            </section>
          </div>
        ) : (
          <div data-git-panel="advanced" className="space-y-4">
            {/* 1. Local Repository Path */}
            {renderLocalDirRow(status.unitDir)}

            {/* 2. Branches */}
            <section className="space-y-3 rounded-xl border border-border-subtle bg-surface-panel p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <GitBranch className="h-4 w-4 text-accent-primary" aria-hidden="true" />
                  <h3 className="text-xs font-semibold text-fg-primary">
                    {formatFluentMessage(l10n, 'workspace-git-branches-title')}
                  </h3>
                </div>
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="text-fg-muted">
                    {formatFluentMessage(l10n, 'workspace-git-current-branch-label')}
                  </span>
                  {status.detached ? (
                    <Badge variant="warning" className="text-[10px]">
                      {formatFluentMessage(l10n, 'workspace-git-detached-head-badge')}
                    </Badge>
                  ) : (
                    <Badge variant="accent" className="font-mono text-[10px]">
                      {status.currentBranch ?? status.headSha?.slice(0, 7) ?? '-'}
                    </Badge>
                  )}
                </div>
              </div>

              {status.branches.length > 0 && (
                <div className="space-y-1.5">
                  {status.branches.map((branch) => (
                    <div
                      key={branch.name}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-canvas px-3 py-1.5"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-mono text-xs text-fg-primary">
                          {branch.name}
                        </span>
                        {branch.upstream !== undefined && (
                          <span className="truncate font-mono text-[10px] text-fg-muted">
                            {branch.upstream}
                          </span>
                        )}
                      </div>

                      {branch.current ? (
                        <Badge variant="success" className="px-1.5 py-0 text-[10px]">
                          {formatFluentMessage(l10n, 'workspace-git-branch-current-badge')}
                        </Badge>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-6 px-2 text-[11px]"
                          disabled={isBusy}
                          data-git-switch-branch={branch.name}
                          onClick={() => {
                            void store.switchOrCreateBranch(branch.name);
                          }}
                        >
                          {formatFluentMessage(l10n, 'workspace-git-switch-branch-btn')}
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2">
                <Input
                  value={newBranchName}
                  disabled={isBusy}
                  data-git-new-branch-input="true"
                  placeholder={formatFluentAttribute(
                    l10n,
                    'workspace-git-new-branch-input',
                    'placeholder',
                  )}
                  aria-label={formatFluentAttribute(
                    l10n,
                    'workspace-git-new-branch-input',
                    'aria-label',
                  )}
                  className="h-8 text-xs"
                  onChange={(event) => setNewBranchName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && newBranchName.trim().length > 0 && !isBusy) {
                      event.preventDefault();
                      void handleCreateBranch();
                    }
                  }}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="h-8 shrink-0 gap-1.5 text-xs"
                  disabled={isBusy || newBranchName.trim().length === 0}
                  data-git-create-branch-btn="true"
                  onClick={() => {
                    void handleCreateBranch();
                  }}
                >
                  {snapshot.busyAction === 'branch' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {formatFluentMessage(
                      l10n,
                      snapshot.busyAction === 'branch'
                        ? 'workspace-git-branch-busy'
                        : 'workspace-git-create-branch-btn',
                    )}
                  </span>
                </Button>
              </div>
            </section>

            {/* 3. Remote Repository (origin) & Sync */}
            <section className="space-y-3 rounded-xl border border-border-subtle bg-surface-panel p-3.5">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Link2 className="h-4 w-4 text-accent-primary" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-fg-primary">
                      {formatFluentMessage(l10n, 'workspace-git-remote-title')}
                    </h3>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {status.aheadCount > 0 && (
                      <Badge
                        variant="accent"
                        data-git-ahead-badge={status.aheadCount}
                        className="text-[10px]"
                      >
                        {formatFluentMessage(l10n, 'workspace-git-sync-ahead', {
                          count: status.aheadCount,
                        })}
                      </Badge>
                    )}
                    {status.behindCount > 0 && (
                      <Badge
                        variant="warning"
                        data-git-behind-badge={status.behindCount}
                        className="text-[10px]"
                      >
                        {formatFluentMessage(l10n, 'workspace-git-sync-behind', {
                          count: status.behindCount,
                        })}
                      </Badge>
                    )}
                  </div>
                </div>

                <p className="text-xs leading-relaxed text-fg-secondary">
                  {formatFluentMessage(l10n, 'workspace-git-remote-desc')}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <Input
                  value={remoteUrlInput}
                  disabled={isBusy}
                  data-git-remote-url-input="true"
                  placeholder={formatFluentAttribute(
                    l10n,
                    'workspace-git-remote-url-input',
                    'placeholder',
                  )}
                  aria-label={formatFluentAttribute(
                    l10n,
                    'workspace-git-remote-url-input',
                    'aria-label',
                  )}
                  className="h-8 font-mono text-xs"
                  onChange={(event) => setRemoteUrlInput(event.target.value)}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="h-8 shrink-0 gap-1.5 text-xs"
                  disabled={isBusy}
                  data-git-save-remote-btn="true"
                  onClick={() => {
                    void handleSaveRemote();
                  }}
                >
                  {snapshot.busyAction === 'remote' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : null}
                  <span>
                    {formatFluentMessage(
                      l10n,
                      snapshot.busyAction === 'remote'
                        ? 'workspace-git-save-remote-busy'
                        : 'workspace-git-save-remote-btn',
                    )}
                  </span>
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 text-xs"
                  disabled={isBusy}
                  data-git-pull-btn="true"
                  onClick={() => {
                    void store.pullRemote();
                  }}
                >
                  {snapshot.busyAction === 'pull' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <ArrowDownToLine className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {formatFluentMessage(
                      l10n,
                      snapshot.busyAction === 'pull'
                        ? 'workspace-git-pull-busy'
                        : 'workspace-git-pull-btn',
                    )}
                  </span>
                </Button>

                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  className="h-8 gap-1.5 text-xs"
                  disabled={isBusy}
                  data-git-push-btn="true"
                  onClick={() => {
                    void store.pushRemote();
                  }}
                >
                  {snapshot.busyAction === 'push' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <ArrowUpFromLine className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {formatFluentMessage(
                      l10n,
                      snapshot.busyAction === 'push'
                        ? 'workspace-git-push-busy'
                        : 'workspace-git-push-btn',
                    )}
                  </span>
                </Button>
              </div>
            </section>
          </div>
        )}
      </div>
    );
  };

  if (!open) {
    return null;
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-workspace-git-dialog="true"
        className="flex max-h-[85vh] max-w-3xl flex-col gap-4 overflow-hidden"
      >
        <DialogHeader className="shrink-0 pr-6">
          <DialogTitle className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-accent-primary" aria-hidden="true" />
            <span>
              {projectTitle !== undefined && projectTitle.trim().length > 0
                ? formatFluentMessage(l10n, 'workspace-git-dialog-title-with-project', {
                    title: projectTitle.trim(),
                  })
                : formatFluentMessage(l10n, 'workspace-git-dialog-title')}
            </span>
          </DialogTitle>
          <DialogDescription>
            {formatFluentMessage(l10n, 'workspace-git-dialog-desc')}
          </DialogDescription>
        </DialogHeader>

        {snapshot.actionError !== null && (
          <div
            role="alert"
            data-git-action-error="true"
            className="flex shrink-0 items-start justify-between gap-2 rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2 text-xs text-status-danger"
          >
            <div className="flex min-w-0 items-start gap-2">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="break-words">{snapshot.actionError}</span>
            </div>
            <button
              type="button"
              className="shrink-0 cursor-pointer"
              aria-label={formatFluentMessage(l10n, 'common-action-close')}
              onClick={() => store.clearFeedback()}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {snapshot.notice !== null && (
          <div
            role="status"
            data-git-action-notice="true"
            className="flex shrink-0 items-center justify-between gap-2 rounded-lg border border-status-success/40 bg-status-success/10 px-3 py-2 text-xs text-status-success"
          >
            <div className="flex min-w-0 items-center gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="break-words">{formatGitNotice(l10n, snapshot.notice)}</span>
            </div>
            <button
              type="button"
              className="shrink-0 cursor-pointer"
              aria-label={formatFluentMessage(l10n, 'common-action-close')}
              onClick={() => store.clearFeedback()}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto pr-1">{renderBody()}</div>
      </DialogContent>
    </Dialog>
  );
}
