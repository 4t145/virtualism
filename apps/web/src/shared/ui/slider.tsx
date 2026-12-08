import * as SliderPrimitive from '@radix-ui/react-slider';
import type { ComponentPropsWithoutRef, Ref } from 'react';
import { cn } from './cn.ts';

export function Slider({
  className,
  ref,
  ...props
}: ComponentPropsWithoutRef<typeof SliderPrimitive.Root> & {
  readonly ref?: Ref<HTMLSpanElement>;
}) {
  return (
    <SliderPrimitive.Root
      ref={ref}
      className={cn('relative flex w-full touch-none select-none items-center', className)}
      {...props}
    >
      <SliderPrimitive.Track className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-surface-elevated border border-border-subtle">
        <SliderPrimitive.Range className="absolute h-full bg-accent-primary" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb className="block h-4 w-4 rounded-full border border-accent-primary bg-surface-canvas shadow transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 cursor-pointer" />
    </SliderPrimitive.Root>
  );
}
