import { useLocalization } from '@fluent/react';
import { type CharacterDef, parseCharacterId, type RoomVisibility } from '@virtualism/shared';
import { useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  AIPromptInput,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../shared/ui.ts';

const PUBLIC_VISIBILITY_VALUE = '__public__';

export interface ActionInputModalProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly mode: 'dm' | 'multi-agent';
  readonly characters: Readonly<Record<string, CharacterDef>>;
  readonly isStreaming: boolean;
  readonly disabled: boolean;
  readonly onSubmitAction: (prompt: string, visibility?: RoomVisibility) => void;
  readonly onCancelTurn: () => void;
}

/**
 * On-demand RPG Custom Action & Spoken Dialogue Modal (`data-dnd-input-dialog="true"`).
 * Unmounted from the game viewport by default so zero `<textarea>` bars clutter the RPG screen;
 * pops up only when the player activates `[Free Action]` and automatically closes upon dispatch.
 */
export function ActionInputModal({
  open,
  onOpenChange,
  mode,
  characters,
  isStreaming,
  disabled,
  onSubmitAction,
  onCancelTurn,
}: ActionInputModalProps) {
  const { l10n } = useLocalization();
  const [draft, setDraft] = useState('');
  const [visibilityKey, setVisibilityKey] = useState<string>(PUBLIC_VISIBILITY_VALUE);

  const actorOptions = Object.values(characters);

  const resolveVisibility = (): RoomVisibility => {
    if (mode !== 'multi-agent' || visibilityKey === PUBLIC_VISIBILITY_VALUE) {
      return 'public';
    }
    try {
      return { whisperTo: parseCharacterId(visibilityKey) };
    } catch {
      return 'public';
    }
  };

  const handleSubmit = (): void => {
    const trimmed = draft.trim();
    if (trimmed.length === 0 || disabled || isStreaming) {
      return;
    }
    const visibility = resolveVisibility();
    setDraft('');
    onOpenChange(false);
    onSubmitAction(trimmed, visibility);
  };

  const visibilityToolbar =
    mode === 'multi-agent' && actorOptions.length > 0 ? (
      <Select value={visibilityKey} onValueChange={setVisibilityKey}>
        <SelectTrigger
          className="h-7 w-44 text-xs"
          aria-label={formatFluentAttribute(l10n, 'dnd-input-visibility-label', 'aria-label')}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={PUBLIC_VISIBILITY_VALUE}>
            {formatFluentMessage(l10n, 'dnd-input-visibility-public')}
          </SelectItem>
          {actorOptions.map((actor) => (
            <SelectItem key={actor.id} value={actor.id}>
              {formatFluentMessage(l10n, 'dnd-input-visibility-whisper', { name: actor.name })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    ) : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-dnd-input-dialog="true" className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{formatFluentMessage(l10n, 'dnd-input-modal-title')}</DialogTitle>
          <DialogDescription>{formatFluentMessage(l10n, 'dnd-input-modal-desc')}</DialogDescription>
        </DialogHeader>

        <AIPromptInput
          value={draft}
          onChange={setDraft}
          onSubmit={handleSubmit}
          onCancel={onCancelTurn}
          running={isStreaming}
          disabled={disabled}
          placeholder={formatFluentAttribute(l10n, 'dnd-input-modal-placeholder', 'placeholder')}
          ariaLabel={formatFluentAttribute(l10n, 'dnd-input-modal-placeholder', 'aria-label')}
          toolbar={visibilityToolbar}
        />
      </DialogContent>
    </Dialog>
  );
}
