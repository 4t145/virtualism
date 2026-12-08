import { useLocalization } from '@fluent/react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatFluentAttribute } from '../i18n.ts';
import { Button } from './button.tsx';
import { cn } from './cn.ts';

export interface AIBranchSelectorProps {
  /** 1-based current branch index. */
  readonly current: number;
  readonly total: number;
  readonly disabled?: boolean;
  readonly statusAriaLabel?: string;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
  readonly className?: string;
}

export function AIBranchSelector({
  current,
  total,
  disabled = false,
  statusAriaLabel,
  onPrevious,
  onNext,
  className,
}: AIBranchSelectorProps) {
  const { l10n } = useLocalization();
  const canPrev = !disabled && current > 1;
  const canNext = !disabled && current < total;

  return (
    <fieldset
      className={cn(
        'inline-flex items-center gap-0.5 rounded-lg border border-border-subtle bg-surface-panel px-1 py-0.5 text-xs text-fg-secondary',
        className,
      )}
      aria-label={statusAriaLabel}
    >
      <Button
        variant="ghost"
        size="icon"
        className="h-6 w-6"
        disabled={!canPrev}
        onClick={onPrevious}
        aria-label={formatFluentAttribute(l10n, 'ai-branch-prev', 'aria-label')}
      >
        <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
      </Button>
      <span className="min-w-9 text-center font-mono text-xs tabular-nums text-fg-primary">
        {current} / {total}
      </span>
      <Button
        variant="ghost"
        size="icon"
        className="h-6 w-6"
        disabled={!canNext}
        onClick={onNext}
        aria-label={formatFluentAttribute(l10n, 'ai-branch-next', 'aria-label')}
      >
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
      </Button>
    </fieldset>
  );
}
