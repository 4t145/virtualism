import { useLocalization } from '@fluent/react';
import * as Collapsible from '@radix-ui/react-collapsible';
import { Brain, ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../i18n.ts';
import { cn } from './cn.ts';

export interface AIReasoningCollapsibleProps {
  readonly text: string;
  readonly streaming?: boolean;
  readonly defaultOpen?: boolean;
  readonly title?: string;
  readonly className?: string;
}

export function AIReasoningCollapsible({
  text,
  streaming = false,
  defaultOpen = false,
  title,
  className,
}: AIReasoningCollapsibleProps) {
  const { l10n } = useLocalization();
  const [open, setOpen] = useState(defaultOpen);
  const label = title ?? formatFluentMessage(l10n, 'ai-reasoning-title');

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={setOpen}
      className={cn(
        'w-full max-w-3xl rounded-lg border border-border-subtle bg-surface-panel/70 text-xs text-fg-secondary',
        className,
      )}
    >
      <Collapsible.Trigger
        aria-label={formatFluentAttribute(l10n, 'ai-reasoning-toggle', 'aria-label')}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-surface-elevated cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 font-medium text-fg-secondary">
          <Brain
            className={cn('h-3.5 w-3.5 text-accent-primary', streaming && 'animate-pulse')}
            aria-hidden="true"
          />
          <span>{label}</span>
        </span>
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 text-fg-muted" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 text-fg-muted" aria-hidden="true" />
        )}
      </Collapsible.Trigger>
      <Collapsible.Content className="border-t border-border-subtle px-3 py-2.5">
        <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-fg-muted">
          {text}
        </pre>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}
