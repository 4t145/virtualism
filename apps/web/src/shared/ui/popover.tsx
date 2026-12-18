import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { cn } from './cn.ts';

interface PopoverContextValue {
  readonly open: boolean;
  readonly setOpen: (nextOpen: boolean) => void;
}

const PopoverContext = createContext<PopoverContextValue | null>(null);

function usePopoverContext(): PopoverContextValue {
  const ctx = useContext(PopoverContext);
  if (ctx === null) {
    throw new Error('Popover compound components must render inside <Popover>');
  }
  return ctx;
}

export interface PopoverProps {
  readonly open?: boolean;
  readonly defaultOpen?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly className?: string;
  readonly children: ReactNode;
}

export function Popover({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  className,
  children,
}: PopoverProps) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const open = controlledOpen ?? internalOpen;
  const containerRef = useRef<HTMLDivElement | null>(null);

  const setOpen = useCallback(
    (nextOpen: boolean): void => {
      if (controlledOpen === undefined) {
        setInternalOpen(nextOpen);
      }
      onOpenChange?.(nextOpen);
    },
    [controlledOpen, onOpenChange],
  );

  useEffect(() => {
    if (!open || typeof document === 'undefined') {
      return undefined;
    }

    const handlePointerDown = (event: MouseEvent): void => {
      const target = event.target;
      if (
        containerRef.current !== null &&
        target instanceof Node &&
        !containerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, setOpen]);

  return (
    <PopoverContext.Provider value={{ open, setOpen }}>
      <div ref={containerRef} className={cn('relative inline-flex', className)}>
        {children}
      </div>
    </PopoverContext.Provider>
  );
}

export interface PopoverTriggerProps {
  readonly children: (props: { readonly open: boolean; readonly toggle: () => void }) => ReactNode;
}

export function PopoverTrigger({ children }: PopoverTriggerProps) {
  const { open, setOpen } = usePopoverContext();
  return <>{children({ open, toggle: () => setOpen(!open) })}</>;
}

export interface PopoverContentProps {
  readonly align?: 'start' | 'end';
  readonly className?: string;
  readonly 'aria-label'?: string;
  readonly children: ReactNode;
}

export function PopoverContent({
  align = 'end',
  className,
  'aria-label': ariaLabel,
  children,
}: PopoverContentProps) {
  const { open } = usePopoverContext();
  if (!open) {
    return null;
  }

  return (
    <div
      role="dialog"
      {...(ariaLabel !== undefined ? { 'aria-label': ariaLabel } : {})}
      className={cn(
        'absolute top-full z-50 mt-1.5 rounded-xl border border-border-strong bg-surface-panel p-3.5 text-fg-primary shadow-xl',
        align === 'end' ? 'right-0' : 'left-0',
        className,
      )}
    >
      {children}
    </div>
  );
}
