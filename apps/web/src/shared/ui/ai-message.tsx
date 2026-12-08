import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import { cn } from './cn.ts';

export type AIMessageVariant = 'user' | 'actor' | 'narration' | 'system';

export interface AIMessageBubbleProps extends HTMLAttributes<HTMLDivElement> {
  readonly variant: AIMessageVariant;
  readonly avatar?: ReactNode;
  readonly header?: ReactNode;
  readonly footer?: ReactNode;
  readonly trailing?: ReactNode;
  readonly accentStyle?: CSSProperties;
}

export function AIMessageBubble({
  variant,
  avatar,
  header,
  footer,
  trailing,
  accentStyle,
  className,
  children,
  ...props
}: AIMessageBubbleProps) {
  if (variant === 'narration') {
    return (
      <div
        className={cn(
          'group relative mx-auto w-full max-w-3xl rounded-xl border border-border-subtle bg-narration px-5 py-3.5 text-narration-fg shadow-xs',
          className,
        )}
        style={accentStyle}
        {...props}
      >
        {header !== undefined && (
          <div className="mb-1.5 flex items-center justify-between gap-2">{header}</div>
        )}
        <div className="text-sm leading-relaxed">{children}</div>
        {trailing !== undefined && (
          <div className="mt-2 flex items-center justify-end gap-1.5">{trailing}</div>
        )}
        {footer !== undefined && (
          <div className="mt-2 border-t border-border-subtle pt-2">{footer}</div>
        )}
      </div>
    );
  }

  const isUser = variant === 'user';

  return (
    <div
      className={cn('group flex w-full gap-3', isUser ? 'justify-end' : 'justify-start', className)}
      style={accentStyle}
      {...props}
    >
      {!isUser && avatar !== undefined && <div className="mt-0.5 shrink-0">{avatar}</div>}
      <div className={cn('flex max-w-[82%] flex-col gap-1', isUser ? 'items-end' : 'items-start')}>
        {header !== undefined && (
          <div className="flex flex-wrap items-center gap-1.5 px-1 text-xs">{header}</div>
        )}
        <div
          className={cn(
            'rounded-2xl border px-4 py-3 text-sm leading-relaxed shadow-xs',
            isUser
              ? 'rounded-tr-sm border-transparent bg-bubble-user text-bubble-user-fg'
              : 'rounded-tl-sm border-border-subtle bg-bubble-actor text-bubble-actor-fg',
          )}
        >
          {children}
          {trailing !== undefined && (
            <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5">{trailing}</div>
          )}
        </div>
        {footer !== undefined && <div className="px-1">{footer}</div>}
      </div>
      {isUser && avatar !== undefined && <div className="mt-0.5 shrink-0">{avatar}</div>}
    </div>
  );
}
