import { useLocalization } from '@fluent/react';
import { Send, Square } from 'lucide-react';
import type { KeyboardEvent, ReactNode } from 'react';
import { formatFluentMessage } from '../i18n.ts';
import { Button } from './button.tsx';
import { cn } from './cn.ts';
import { Textarea } from './input.tsx';

export interface AIPromptInputProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onSubmit: () => void;
  readonly onCancel?: () => void;
  readonly running?: boolean;
  readonly disabled?: boolean;
  readonly placeholder?: string;
  readonly ariaLabel?: string;
  readonly toolbar?: ReactNode;
  readonly sendLabel?: string;
  readonly stopLabel?: string;
  readonly className?: string;
}

export function AIPromptInput({
  value,
  onChange,
  onSubmit,
  onCancel,
  running = false,
  disabled = false,
  placeholder,
  ariaLabel,
  toolbar,
  sendLabel,
  stopLabel,
  className,
}: AIPromptInputProps) {
  const { l10n } = useLocalization();
  const canSend = !disabled && !running && value.trim().length > 0;

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (canSend) {
        onSubmit();
      }
    }
  };

  return (
    <div
      className={cn(
        'flex flex-col gap-2 rounded-xl border border-border-strong bg-surface-panel p-2.5 shadow-sm focus-within:ring-2 focus-within:ring-ring',
        className,
      )}
    >
      <Textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={ariaLabel}
        rows={2}
        className="max-h-48 min-h-12 resize-none border-0 bg-transparent px-1.5 py-1 focus-visible:ring-0"
      />
      <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">{toolbar}</div>
        <div className="flex shrink-0 items-center gap-1.5">
          {running && onCancel !== undefined ? (
            <Button variant="destructive" size="sm" onClick={onCancel}>
              <Square className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{stopLabel ?? formatFluentMessage(l10n, 'ai-prompt-stop')}</span>
            </Button>
          ) : (
            <Button variant="default" size="sm" disabled={!canSend} onClick={onSubmit}>
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{sendLabel ?? formatFluentMessage(l10n, 'ai-prompt-send')}</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
