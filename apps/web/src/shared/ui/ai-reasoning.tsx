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

function extractReasoningTailPreview(text: string): string {
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const trimmed = lines[i]?.trim() ?? '';
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return '';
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
  const tailPreview = streaming && !open ? extractReasoningTailPreview(text) : '';

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={setOpen}
      className={cn(
        'w-full max-w-3xl overflow-hidden rounded-lg border text-xs text-fg-secondary transition-colors',
        streaming
          ? 'border-accent-primary/40 bg-accent-primary/5'
          : 'border-border-subtle bg-surface-panel/70',
        className,
      )}
    >
      <Collapsible.Trigger
        aria-label={formatFluentAttribute(l10n, 'ai-reasoning-toggle', 'aria-label')}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-surface-elevated cursor-pointer"
      >
        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-fg-secondary">
          <Brain
            className={cn('h-3.5 w-3.5 shrink-0 text-accent-primary', streaming && 'animate-pulse')}
            aria-hidden="true"
          />
          <span className="shrink-0">{label}</span>
          {streaming && (
            <span
              data-ai-reasoning-streaming="true"
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-accent-primary animate-pulse"
            >
              <span>{formatFluentMessage(l10n, 'ai-reasoning-streaming-badge')}</span>
              {text.length > 0 && (
                <span className="font-mono tabular-nums">
                  {formatFluentMessage(l10n, 'ai-reasoning-chars', { chars: text.length })}
                </span>
              )}
            </span>
          )}
        </span>
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
        )}
      </Collapsible.Trigger>
      {streaming && !open && tailPreview.length > 0 && (
        <div
          data-ai-reasoning-preview="true"
          className="border-t border-border-subtle/70 px-3 py-1.5"
        >
          <p className="line-clamp-1 text-[11px] leading-snug text-fg-muted">{tailPreview}</p>
        </div>
      )}
      <Collapsible.Content className="border-t border-border-subtle px-3 py-2.5">
        <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-fg-muted">
          {text}
        </pre>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}
