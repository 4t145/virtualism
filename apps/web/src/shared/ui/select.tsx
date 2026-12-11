import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import type { ComponentPropsWithoutRef, Ref } from 'react';
import { cn } from './cn.ts';

export const Select = SelectPrimitive.Root;
export const SelectGroup = SelectPrimitive.Group;
export const SelectValue = SelectPrimitive.Value;

export function SelectTrigger({
  className,
  children,
  ref,
  ...props
}: ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger> & {
  readonly ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <SelectPrimitive.Trigger
      ref={ref}
      className={cn(
        'flex h-9 w-full min-w-0 items-center justify-between gap-2 overflow-hidden rounded-lg border border-border-strong bg-surface-canvas px-3 py-1.5 text-left text-sm whitespace-nowrap text-fg-primary focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer [&>span]:block [&>span]:min-w-0 [&>span]:flex-1 [&>span]:truncate',
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDown className="h-4 w-4 text-fg-muted shrink-0" aria-hidden="true" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

export function SelectContent({
  className,
  children,
  position = 'popper',
  ref,
  ...props
}: ComponentPropsWithoutRef<typeof SelectPrimitive.Content> & {
  readonly ref?: Ref<HTMLDivElement>;
}) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        ref={ref}
        position={position}
        className={cn(
          'relative z-50 max-h-72 min-w-[var(--radix-select-trigger-width)] max-w-[min(26rem,90vw)] overflow-hidden rounded-lg border border-border-strong bg-surface-elevated text-fg-primary shadow-lg',
          className,
        )}
        {...props}
      >
        <SelectPrimitive.Viewport className="w-full p-1">{children}</SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

export function SelectItem({
  className,
  children,
  ref,
  title,
  ...props
}: ComponentPropsWithoutRef<typeof SelectPrimitive.Item> & {
  readonly ref?: Ref<HTMLDivElement>;
}) {
  const resolvedTitle = title ?? (typeof children === 'string' ? children : undefined);

  return (
    <SelectPrimitive.Item
      ref={ref}
      {...(resolvedTitle !== undefined ? { title: resolvedTitle } : {})}
      className={cn(
        'relative flex w-full min-w-0 cursor-pointer select-none items-center overflow-hidden rounded-md py-1.5 pr-2 pl-7 text-sm text-fg-primary outline-none focus:bg-surface-panel data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
        className,
      )}
      {...props}
    >
      <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <Check className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <span className="block min-w-0 flex-1 truncate">
        <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      </span>
    </SelectPrimitive.Item>
  );
}

export function SelectLabel({
  className,
  ref,
  ...props
}: ComponentPropsWithoutRef<typeof SelectPrimitive.Label> & {
  readonly ref?: Ref<HTMLDivElement>;
}) {
  return (
    <SelectPrimitive.Label
      ref={ref}
      className={cn('px-2 py-1 text-xs font-semibold text-fg-muted', className)}
      {...props}
    />
  );
}

export function SelectSeparator({
  className,
  ref,
  ...props
}: ComponentPropsWithoutRef<typeof SelectPrimitive.Separator> & {
  readonly ref?: Ref<HTMLDivElement>;
}) {
  return (
    <SelectPrimitive.Separator
      ref={ref}
      className={cn('-mx-1 my-1 h-px bg-border-subtle', className)}
      {...props}
    />
  );
}
