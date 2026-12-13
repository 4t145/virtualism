import * as CollapsiblePrimitive from '@radix-ui/react-collapsible';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { cn } from './cn.ts';

export const Collapsible = CollapsiblePrimitive.Root;
export const CollapsibleTrigger = CollapsiblePrimitive.Trigger;
export const CollapsibleContent = CollapsiblePrimitive.Content;

export interface CollapsiblePanelProps {
  readonly title: string;
  readonly defaultOpen?: boolean;
  readonly headerActions?: ReactNode;
  readonly children: ReactNode;
  readonly className?: string;
}

export function CollapsiblePanel({
  title,
  defaultOpen = false,
  headerActions,
  children,
  className,
}: CollapsiblePanelProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <CollapsiblePrimitive.Root
      open={open}
      onOpenChange={setOpen}
      className={cn(
        'overflow-hidden rounded-lg border border-border-subtle bg-surface-panel text-fg-primary',
        className,
      )}
    >
      <div className="flex items-center gap-1 transition-colors hover:bg-surface-elevated">
        <CollapsiblePrimitive.Trigger className="flex min-w-0 flex-1 items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium text-fg-primary cursor-pointer">
          <span className="truncate">{title}</span>
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
          )}
        </CollapsiblePrimitive.Trigger>
        {headerActions !== undefined && (
          <div className="flex shrink-0 items-center pr-2">{headerActions}</div>
        )}
      </div>
      <CollapsiblePrimitive.Content className="border-t border-border-subtle px-3 py-2.5">
        {children}
      </CollapsiblePrimitive.Content>
    </CollapsiblePrimitive.Root>
  );
}
