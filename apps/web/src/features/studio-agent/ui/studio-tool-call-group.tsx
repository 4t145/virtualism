import { useLocalization } from '@fluent/react';
import { assertNever } from '@virtualism/shared';
import { CheckCircle2, ChevronDown, ChevronRight, Layers, Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import { cn } from '../../../shared/ui.ts';
import type { StudioToolCallView } from '../model/studio-agent-store.ts';
import type { StudioToolCallGroupSegment, StudioToolCategory } from '../model/tool-call-groups.ts';

function resolveCategoryMessageId(category: StudioToolCategory): string {
  switch (category) {
    case 'read':
      return 'studio-agent-tool-cat-read';
    case 'search':
      return 'studio-agent-tool-cat-search';
    case 'edit':
      return 'studio-agent-tool-cat-edit';
    case 'delete':
      return 'studio-agent-tool-cat-delete';
    case 'validate':
      return 'studio-agent-tool-cat-validate';
    case 'image':
      return 'studio-agent-tool-cat-image';
    case 'create':
      return 'studio-agent-tool-cat-create';
    case 'other':
      return 'studio-agent-tool-cat-other';
    default:
      return assertNever(category);
  }
}

export interface StudioToolCallGroupProps {
  readonly group: Readonly<StudioToolCallGroupSegment>;
  readonly expanded: boolean;
  readonly onToggle: (groupId: string) => void;
  readonly renderToolCallCard: (call: Readonly<StudioToolCallView>) => ReactNode;
}

export function StudioToolCallGroup({
  group,
  expanded,
  onToggle,
  renderToolCallCard,
}: StudioToolCallGroupProps) {
  const { l10n } = useLocalization();
  const { summary } = group;

  const summaryTitle = summary.hasRunning
    ? formatFluentMessage(l10n, 'studio-agent-tool-group-running', {
        done: summary.completedCount,
        total: summary.totalCount,
      })
    : formatFluentMessage(l10n, 'studio-agent-tool-group-settled', {
        count: summary.totalCount,
      });

  const categoryBreakdown = summary.categories
    .map(({ category, count }) =>
      formatFluentMessage(l10n, resolveCategoryMessageId(category), { count }),
    )
    .join(' · ');

  const hasDiffStats = summary.addedLines > 0 || summary.removedLines > 0;

  return (
    <div data-studio-tool-group="true" data-studio-tool-group-count={group.calls.length}>
      <button
        type="button"
        data-studio-toggle-tool-group={group.groupId}
        aria-expanded={expanded}
        onClick={() => onToggle(group.groupId)}
        className={cn(
          'flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left text-xs transition-colors cursor-pointer',
          summary.hasRunning
            ? 'border-accent-primary/45 bg-accent-primary/5 hover:bg-accent-primary/10'
            : 'border-border-subtle bg-surface-canvas hover:bg-surface-elevated',
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
          )}
          <Layers className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
          <span className="shrink-0 font-medium text-fg-primary">{summaryTitle}</span>
          {categoryBreakdown.length > 0 && (
            <span
              data-studio-tool-group-categories="true"
              title={categoryBreakdown}
              className="min-w-0 truncate text-[11px] text-fg-muted"
            >
              {categoryBreakdown}
            </span>
          )}
        </span>

        <span className="flex shrink-0 items-center gap-1.5">
          {hasDiffStats && (
            <span
              data-studio-tool-group-diff-stats="true"
              className="flex items-center gap-1 font-mono text-[10px] tabular-nums"
            >
              {summary.addedLines > 0 && (
                <span className="text-status-success">+{summary.addedLines}</span>
              )}
              {summary.removedLines > 0 && (
                <span className="text-status-danger">-{summary.removedLines}</span>
              )}
            </span>
          )}
          <span className="shrink-0">
            {summary.hasRunning ? (
              <Loader2
                className="h-3.5 w-3.5 animate-spin text-accent-primary"
                aria-hidden="true"
              />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5 text-status-success" aria-hidden="true" />
            )}
          </span>
        </span>
      </button>

      {expanded && (
        <div className="mt-1.5 space-y-1.5 border-l-2 border-border-subtle pl-2.5">
          {group.calls.map(renderToolCallCard)}
        </div>
      )}

      {!expanded && group.runningCalls.length > 0 && (
        <div className="mt-1.5 space-y-1.5 border-l-2 border-accent-primary/35 pl-2.5">
          {group.runningCalls.map(renderToolCallCard)}
        </div>
      )}
    </div>
  );
}
