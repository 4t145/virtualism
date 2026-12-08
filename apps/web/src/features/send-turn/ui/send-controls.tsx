import { useLocalization } from '@fluent/react';
import { Send, Square } from 'lucide-react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import { Button } from '../../../shared/ui.ts';

export interface SendControlsProps {
  readonly running: boolean;
  readonly disabled: boolean;
  readonly canSend: boolean;
  readonly onSend: () => void;
  readonly onCancel: () => void;
}

export function SendControls({ running, disabled, canSend, onSend, onCancel }: SendControlsProps) {
  const { l10n } = useLocalization();

  if (running) {
    return (
      <Button variant="destructive" size="sm" disabled={disabled} onClick={onCancel}>
        <Square className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{formatFluentMessage(l10n, 'ai-prompt-stop')}</span>
      </Button>
    );
  }

  return (
    <Button variant="default" size="sm" disabled={disabled || !canSend} onClick={onSend}>
      <Send className="h-3.5 w-3.5" aria-hidden="true" />
      <span>{formatFluentMessage(l10n, 'ai-prompt-send')}</span>
    </Button>
  );
}
