import { useLocalization } from '@fluent/react';
import {
  type CharacterDef,
  parseCharacterId,
  type RoomVisibility,
  type SessionId,
} from '@virtualism/shared';
import { EyeOff, Users } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { SendTurnController } from '../features/send-turn.ts';
import { formatFluentAttribute, formatFluentMessage } from '../shared/i18n.ts';
import {
  AIPromptInput,
  Badge,
  cn,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useTavernShell,
} from '../shared/ui.ts';

const PUBLIC_TARGET_VALUE = '__public__';

export interface ChatComposerWidgetProps {
  readonly sessionId?: SessionId;
  readonly controller: SendTurnController;
  readonly mode?: 'dm' | 'multi-agent';
  readonly characters?: Readonly<Record<string, CharacterDef>>;
  readonly running?: boolean;
  readonly className?: string;
}

export function ChatComposerWidget({
  sessionId,
  controller,
  mode = 'dm',
  characters = {},
  running = false,
  className,
}: ChatComposerWidgetProps) {
  const { l10n } = useLocalization();
  const { renderSlot } = useTavernShell();
  const phase = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const [draft, setDraft] = useState('');
  const [targetValue, setTargetValue] = useState<string>(PUBLIC_TARGET_VALUE);

  const characterList = Object.values(characters);

  // Reset whisper target when switching sessions or if the targeted actor leaves the room.
  useEffect(() => {
    if (targetValue !== PUBLIC_TARGET_VALUE && characters[targetValue] === undefined) {
      setTargetValue(PUBLIC_TARGET_VALUE);
    }
  }, [characters, targetValue]);

  const disabled =
    sessionId === undefined || phase.kind === 'sending' || phase.kind === 'cancelling';

  const resolveVisibility = (): RoomVisibility => {
    if (targetValue === PUBLIC_TARGET_VALUE) {
      return 'public';
    }
    const targetCharacter = characters[targetValue];
    if (targetCharacter !== undefined) {
      return { whisperTo: targetCharacter.id };
    }
    try {
      return { whisperTo: parseCharacterId(targetValue) };
    } catch {
      return 'public';
    }
  };

  const handleSubmit = async (): Promise<void> => {
    if (sessionId === undefined) {
      return;
    }
    const text = draft.trim();
    if (text.length === 0) {
      return;
    }
    const outcome =
      mode === 'multi-agent'
        ? await controller.sendRoomTurn(sessionId, text, { visibility: resolveVisibility() })
        : await controller.send(sessionId, text);
    if (outcome.ok) {
      setDraft('');
    }
  };

  const handleCancel = async (): Promise<void> => {
    if (sessionId === undefined) {
      return;
    }
    await controller.cancel(sessionId);
  };

  const pluginToolbar = sessionId !== undefined ? renderSlot('tavern.composer.toolbar', {}) : null;

  const composedToolbar = (
    <div className="flex flex-wrap items-center gap-2">
      {mode === 'multi-agent' && characterList.length > 0 && (
        <div className="flex items-center gap-1.5">
          {targetValue === PUBLIC_TARGET_VALUE ? (
            <Users className="h-3.5 w-3.5 text-fg-muted" aria-hidden="true" />
          ) : (
            <EyeOff className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
          )}
          <Select value={targetValue} onValueChange={setTargetValue} disabled={disabled}>
            <SelectTrigger
              className="h-7 w-auto min-w-36 text-xs"
              aria-label={formatFluentAttribute(
                l10n,
                'chat-composer-visibility-label',
                'aria-label',
              )}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={PUBLIC_TARGET_VALUE}>
                {formatFluentMessage(l10n, 'chat-composer-visibility-public')}
              </SelectItem>
              {characterList.map((character) => (
                <SelectItem key={character.id} value={character.id}>
                  {formatFluentMessage(l10n, 'chat-composer-visibility-whisper', {
                    name: character.name,
                  })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {pluginToolbar}
    </div>
  );

  return (
    <div
      className={cn(
        'shrink-0 border-t border-border-subtle bg-surface-canvas px-4 py-3',
        className,
      )}
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-2">
        {phase.kind === 'error' && (
          <Badge variant="danger">
            {formatFluentMessage(l10n, 'chat-composer-error', { message: phase.message })}
          </Badge>
        )}

        {sessionId === undefined && (
          <p className="text-xs text-fg-muted">
            {formatFluentMessage(l10n, 'chat-composer-no-session')}
          </p>
        )}

        <AIPromptInput
          value={draft}
          onChange={(next) => {
            if (phase.kind === 'error') {
              controller.clearError();
            }
            setDraft(next);
          }}
          onSubmit={() => {
            void handleSubmit();
          }}
          onCancel={() => {
            void handleCancel();
          }}
          running={running}
          disabled={disabled}
          placeholder={formatFluentAttribute(l10n, 'chat-composer-input', 'placeholder')}
          ariaLabel={formatFluentAttribute(l10n, 'chat-composer-input', 'aria-label')}
          toolbar={composedToolbar}
        />
      </div>
    </div>
  );
}
