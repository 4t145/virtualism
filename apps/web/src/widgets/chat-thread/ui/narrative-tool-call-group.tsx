import { useLocalization } from '@fluent/react';
import { CheckCircle2, ChevronDown, ChevronRight, Loader2, Wrench } from 'lucide-react';
import { MechanicRollCard } from '../../../entities/mechanic-roll.ts';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import { cn } from '../../../shared/ui.ts';
import type { NarrativeToolCallGroupSegment } from '../model/tool-call-groups.ts';

export interface NarrativeToolCallGroupProps {
  readonly group: Readonly<NarrativeToolCallGroupSegment>;
  readonly expanded: boolean;
  readonly onToggle: (groupId: string) => void;
}

export function NarrativeToolCallGroup({ group, expanded, onToggle }: NarrativeToolCallGroupProps) {
  const { l10n } = useLocalization();

  const summaryTitle = group.hasRunning
    ? formatFluentMessage(l10n, 'narrative-tool-group-running', {
        done: group.completedCount,
        total: group.totalCount,
      })
    : formatFluentMessage(l10n, 'narrative-tool-group-settled', {
        count: group.totalCount,
      });

  return (
    <div
      data-narrative-tool-group="true"
      data-narrative-tool-group-count={group.calls.length}
      className="mx-auto w-full max-w-2xl"
    >
      <button
        type="button"
        data-narrative-toggle-tool-group={group.groupId}
        aria-expanded={expanded}
        onClick={() => onToggle(group.groupId)}
        className={cn(
          'flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors cursor-pointer',
          group.hasRunning
            ? 'border-accent-primary/45 bg-accent-primary/5 hover:bg-accent-primary/10'
            : 'border-border-subtle bg-surface-panel hover:bg-surface-elevated',
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
          )}
          <Wrench className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
          <span className="truncate font-medium text-fg-primary">{summaryTitle}</span>
        </span>
        <span className="shrink-0">
          {group.hasRunning ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-accent-primary" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 text-status-success" aria-hidden="true" />
          )}
        </span>
      </button>

      {expanded && (
        <div className="mt-1.5 space-y-1.5 border-l-2 border-border-subtle pl-2.5">
          {group.calls.map((call) => (
            <MechanicRollCard key={call.callId} invocation={call} className="max-w-none" />
          ))}
        </div>
      )}

      {!expanded && group.runningCalls.length > 0 && (
        <div className="mt-1.5 space-y-1.5 border-l-2 border-accent-primary/35 pl-2.5">
          {group.runningCalls.map((call) => (
            <MechanicRollCard key={call.callId} invocation={call} className="max-w-none" />
          ))}
        </div>
      )}
    </div>
  );
}
