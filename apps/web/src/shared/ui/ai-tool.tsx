import { useLocalization } from '@fluent/react';
import * as Collapsible from '@radix-ui/react-collapsible';
import { CheckCircle2, ChevronDown, ChevronRight, Loader2, Wrench, XCircle } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../i18n.ts';
import { cn } from './cn.ts';
import { Badge } from './input.tsx';

export type AIToolStatus = 'running' | 'success' | 'error';

export interface AIToolResultCardProps {
  readonly title: string;
  readonly subtitle?: string;
  readonly status: AIToolStatus;
  readonly summary?: ReactNode;
  readonly details?: ReactNode;
  readonly defaultOpen?: boolean;
  readonly icon?: ReactNode;
  readonly className?: string;
}

export function AIToolResultCard({
  title,
  subtitle,
  status,
  summary,
  details,
  defaultOpen = false,
  icon,
  className,
}: AIToolResultCardProps) {
  const { l10n } = useLocalization();
  const [open, setOpen] = useState(defaultOpen);

  const statusBadgeVariant =
    status === 'success' ? 'success' : status === 'error' ? 'danger' : 'accent';
  const statusLabel =
    status === 'success'
      ? formatFluentMessage(l10n, 'ai-tool-status-success')
      : status === 'error'
        ? formatFluentMessage(l10n, 'ai-tool-status-error')
        : formatFluentMessage(l10n, 'ai-tool-status-running');

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={setOpen}
      className={cn(
        'w-full max-w-3xl overflow-hidden rounded-xl border border-border-subtle bg-surface-panel text-xs text-fg-primary shadow-xs',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-surface-elevated text-accent-primary">
            {icon ?? <Wrench className="h-3.5 w-3.5" aria-hidden="true" />}
          </span>
          <div className="min-w-0">
            <div className="truncate font-semibold text-fg-primary">{title}</div>
            {subtitle !== undefined && (
              <div className="truncate text-xs text-fg-muted">{subtitle}</div>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Badge variant={statusBadgeVariant}>
            {status === 'running' && (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            )}
            {status === 'success' && <CheckCircle2 className="h-3 w-3" aria-hidden="true" />}
            {status === 'error' && <XCircle className="h-3 w-3" aria-hidden="true" />}
            <span>{statusLabel}</span>
          </Badge>
          {details !== undefined && (
            <Collapsible.Trigger
              aria-label={formatFluentAttribute(l10n, 'ai-tool-toggle', 'aria-label')}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-elevated hover:text-fg-primary cursor-pointer"
            >
              {open ? (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </Collapsible.Trigger>
          )}
        </div>
      </div>

      {summary !== undefined && (
        <div className="border-t border-border-subtle bg-surface-canvas/50 px-3.5 py-2">
          {summary}
        </div>
      )}

      {details !== undefined && (
        <Collapsible.Content className="border-t border-border-subtle bg-surface-canvas px-3.5 py-2.5">
          {details}
        </Collapsible.Content>
      )}
    </Collapsible.Root>
  );
}
