import { useLocalization } from '@fluent/react';
import {
  assertNever,
  type WorkspaceGitDiffFileEntry,
  type WorkspaceGitFileStatus,
} from '@virtualism/shared';
import { AlertCircle, FileDiff, FileImage, Loader2, X } from 'lucide-react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, type BadgeProps, Button, cn } from '../../../shared/ui.ts';
import type { WorkspaceGitDiffViewState } from '../model/workspace-git-store.ts';

export interface WorkspaceGitDiffViewProps {
  readonly diffView: WorkspaceGitDiffViewState;
  readonly onClose: () => void;
}

type PatchLineKind = 'hunk' | 'added' | 'removed' | 'meta' | 'context';

function resolveFileStatusBadgeMeta(status: WorkspaceGitFileStatus): {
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

function classifyUnifiedPatchLine(line: string): PatchLineKind {
  if (line.startsWith('@@')) {
    return 'hunk';
  }
  if (
    line.startsWith('diff --git ') ||
    line.startsWith('index ') ||
    line.startsWith('--- ') ||
    line.startsWith('+++ ') ||
    line.startsWith('new file mode ') ||
    line.startsWith('deleted file mode ') ||
    line.startsWith('rename from ') ||
    line.startsWith('rename to ') ||
    line.startsWith('similarity index ')
  ) {
    return 'meta';
  }
  if (line.startsWith('+')) {
    return 'added';
  }
  if (line.startsWith('-')) {
    return 'removed';
  }
  return 'context';
}

function patchLineClassName(kind: PatchLineKind): string {
  switch (kind) {
    case 'hunk':
      return 'bg-accent-primary/10 text-accent-primary font-semibold';
    case 'added':
      return 'bg-status-success/10 text-status-success';
    case 'removed':
      return 'bg-status-danger/10 text-status-danger';
    case 'meta':
      return 'text-fg-muted';
    case 'context':
      return 'text-fg-secondary';
    default:
      return assertNever(kind);
  }
}

function renderFileDiffEntry(
  entry: WorkspaceGitDiffFileEntry,
  l10n: ReturnType<typeof useLocalization>['l10n'],
) {
  const statusMeta = resolveFileStatusBadgeMeta(entry.status);
  const patchLines = entry.patch.length > 0 ? entry.patch.split('\n') : [];

  return (
    <div
      key={`${entry.oldPath ?? ''}:${entry.path}`}
      data-git-diff-file={entry.path}
      className="overflow-hidden rounded-lg border border-border-subtle bg-surface-canvas"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-surface-panel px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <Badge variant={statusMeta.variant} className="px-1.5 py-0 text-[10px]">
            {formatFluentMessage(l10n, statusMeta.l10nKey)}
          </Badge>
          <span className="truncate font-mono text-xs text-fg-primary">
            {entry.oldPath !== undefined ? `${entry.oldPath} → ${entry.path}` : entry.path}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
          {!entry.isBinary && (
            <>
              <span className="text-status-success">{`+${entry.addedLines}`}</span>
              <span className="text-status-danger">{`-${entry.removedLines}`}</span>
            </>
          )}
        </div>
      </div>

      {entry.isBinary ? (
        <div
          data-git-diff-binary={entry.path}
          className="flex items-center gap-2 px-3 py-2.5 text-xs text-fg-muted"
        >
          <FileImage className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'workspace-git-diff-binary')}</span>
        </div>
      ) : patchLines.length > 0 ? (
        <div className="max-h-64 overflow-auto font-mono text-[11px] leading-5">
          {patchLines.map((line, idx) => {
            const lineKind = classifyUnifiedPatchLine(line);
            return (
              <div
                key={`${entry.path}:L${idx}`}
                data-git-diff-line={lineKind}
                className={cn('whitespace-pre px-3 py-0.5', patchLineClassName(lineKind))}
              >
                {line.length > 0 ? line : ' '}
              </div>
            );
          })}
        </div>
      ) : null}

      {entry.truncated === true && (
        <div
          data-git-diff-file-truncated={entry.path}
          className="border-t border-border-subtle bg-surface-panel px-3 py-1.5 text-[11px] text-status-warning"
        >
          {formatFluentMessage(l10n, 'workspace-git-diff-file-truncated')}
        </div>
      )}
    </div>
  );
}

export function WorkspaceGitDiffView({ diffView, onClose }: WorkspaceGitDiffViewProps) {
  const { l10n } = useLocalization();

  if (diffView.kind === 'idle') {
    return null;
  }

  const targetTitle =
    diffView.target.kind === 'working-tree'
      ? formatFluentMessage(l10n, 'workspace-git-diff-working-title')
      : formatFluentMessage(l10n, 'workspace-git-diff-commit-title', {
          sha: diffView.target.sha.slice(0, 7),
        });

  return (
    <section
      data-git-diff-inspector="true"
      className="space-y-2.5 rounded-xl border border-border-strong bg-surface-panel p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <FileDiff className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
          <h4 className="truncate text-xs font-semibold text-fg-primary">{targetTitle}</h4>
          {diffView.kind === 'ready' && (
            <Badge variant="muted" className="font-mono text-[10px] tabular-nums">
              {formatFluentMessage(l10n, 'workspace-git-diff-summary', {
                files: diffView.diff.files.length,
                added: diffView.diff.totalAddedLines,
                removed: diffView.diff.totalRemovedLines,
              })}
            </Badge>
          )}
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-2 text-xs"
          data-git-close-diff="true"
          aria-label={formatFluentAttribute(l10n, 'workspace-git-diff-close-btn', 'aria-label')}
          title={formatFluentAttribute(l10n, 'workspace-git-diff-close-btn', 'title')}
          onClick={onClose}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'workspace-git-diff-close-btn')}</span>
        </Button>
      </div>

      {diffView.kind === 'loading' ? (
        <div className="flex items-center gap-2 py-4 text-xs text-fg-secondary">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-accent-primary" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'workspace-git-diff-loading')}</span>
        </div>
      ) : diffView.kind === 'error' ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2 text-xs text-status-danger"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="break-words">{diffView.message}</span>
        </div>
      ) : diffView.diff.files.length === 0 ? (
        <p className="py-3 text-xs text-fg-muted">
          {formatFluentMessage(l10n, 'workspace-git-diff-empty')}
        </p>
      ) : (
        <div className="space-y-2">
          {diffView.diff.truncated === true && (
            <div
              data-git-diff-truncated="true"
              className="rounded-lg border border-status-warning/40 bg-status-warning/10 px-3 py-1.5 text-xs text-status-warning"
            >
              {formatFluentMessage(l10n, 'workspace-git-diff-truncated')}
            </div>
          )}
          <div className="space-y-2">
            {diffView.diff.files.map((entry) => renderFileDiffEntry(entry, l10n))}
          </div>
        </div>
      )}
    </section>
  );
}
