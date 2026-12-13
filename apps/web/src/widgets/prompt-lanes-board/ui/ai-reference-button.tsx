import { useLocalization } from '@fluent/react';
import { AtSign } from 'lucide-react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import { Button, cn } from '../../../shared/ui.ts';

export interface AiReferenceButtonProps {
  readonly mention: string;
  readonly onReference: (mention: string) => void;
  readonly variant?: 'compact' | 'labeled';
  readonly className?: string;
}

/**
 * Uniform non-destructive "Reference in AI Chat" (`在 AI 会话中引用`) trigger button
 * rendered on every referenceable element across Prompt Studio. Stops click propagation
 * so activating it inside clickable tree rows or cards never triggers unintended navigation.
 */
export function AiReferenceButton({
  mention,
  onReference,
  variant = 'compact',
  className,
}: AiReferenceButtonProps) {
  const { l10n } = useLocalization();
  const accessibleLabel = formatFluentMessage(l10n, 'common-action-reference-in-ai-aria', {
    mention,
  });

  if (variant === 'labeled') {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-reference-mention={mention}
        aria-label={accessibleLabel}
        title={accessibleLabel}
        className={cn(
          'h-7 shrink-0 gap-1 border-border-subtle bg-surface-canvas px-2 text-xs text-fg-secondary hover:border-accent-primary/50 hover:bg-surface-elevated hover:text-accent-primary',
          className,
        )}
        onClick={(event) => {
          event.stopPropagation();
          onReference(mention);
        }}
      >
        <AtSign className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
        <span>{formatFluentMessage(l10n, 'common-action-reference-in-ai')}</span>
      </Button>
    );
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      data-reference-mention={mention}
      aria-label={accessibleLabel}
      title={accessibleLabel}
      className={cn(
        'h-6 w-6 shrink-0 text-fg-muted hover:bg-surface-elevated hover:text-accent-primary',
        className,
      )}
      onClick={(event) => {
        event.stopPropagation();
        onReference(mention);
      }}
    >
      <AtSign className="h-3 w-3" aria-hidden="true" />
    </Button>
  );
}
