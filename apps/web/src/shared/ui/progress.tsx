import * as ProgressPrimitive from '@radix-ui/react-progress';
import type { ComponentPropsWithoutRef, Ref } from 'react';
import { cn } from './cn.ts';

export interface ProgressProps extends ComponentPropsWithoutRef<typeof ProgressPrimitive.Root> {
  readonly value?: number;
  readonly max?: number;
  readonly indicatorClassName?: string;
  readonly ref?: Ref<HTMLDivElement>;
}

export function Progress({
  className,
  indicatorClassName,
  value = 0,
  max = 100,
  ref,
  ...props
}: ProgressProps) {
  const safeMax = max > 0 ? max : 100;
  const clampedPct = Math.max(0, Math.min(100, (value / safeMax) * 100));
  return (
    <ProgressPrimitive.Root
      ref={ref}
      value={value}
      max={safeMax}
      className={cn(
        'relative h-2 w-full overflow-hidden rounded-full bg-surface-elevated border border-border-subtle',
        className,
      )}
      {...props}
    >
      <ProgressPrimitive.Indicator
        className={cn(
          'h-full w-full flex-1 bg-accent-primary transition-transform duration-300',
          indicatorClassName,
        )}
        style={{ transform: `translateX(-${100 - clampedPct}%)` }}
      />
    </ProgressPrimitive.Root>
  );
}
