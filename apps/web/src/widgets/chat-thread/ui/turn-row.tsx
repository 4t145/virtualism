import { useLocalization } from '@fluent/react';
import type { CharacterDef, RoomVisibility, SessionId } from '@virtualism/shared';
import { EyeOff, Sparkles } from 'lucide-react';
import type { CSSProperties } from 'react';
import { CharacterAvatarBadge } from '../../../entities/character-card.ts';
import { MechanicRollCard } from '../../../entities/mechanic-roll.ts';
import {
  NarrationBar,
  type NarrativeTurn,
  SpeechBubble,
} from '../../../entities/narrative-turn.ts';
import { BranchBar, type BranchNavigationStore } from '../../../features/branch-navigation.ts';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import {
  AIMessageBubble,
  AIReasoningCollapsible,
  Badge,
  SafeMarkdown,
  useTavernShell,
} from '../../../shared/ui.ts';

interface CompanionAccentStyle extends CSSProperties {
  readonly '--vt-actor-hue'?: string;
}

export interface TurnRowProps {
  readonly sessionId?: SessionId;
  readonly turn: NarrativeTurn;
  readonly characters: Readonly<Record<string, CharacterDef>>;
  readonly dramaXmlEnabled?: boolean;
  readonly branchStore?: BranchNavigationStore;
  readonly isStreamingSession?: boolean;
}

function renderWhisperBadge(
  visibility: RoomVisibility,
  characters: Readonly<Record<string, CharacterDef>>,
  format: (id: string, args?: Record<string, string | number>) => string,
) {
  if (visibility === 'public') {
    return null;
  }
  const targetName = characters[visibility.whisperTo]?.name ?? visibility.whisperTo;
  return (
    <Badge variant="accent">
      <EyeOff className="h-3 w-3" aria-hidden="true" />
      <span>{format('narrative-whisper-badge', { target: targetName })}</span>
    </Badge>
  );
}

export function TurnRow({
  sessionId,
  turn,
  characters,
  dramaXmlEnabled = true,
  branchStore,
  isStreamingSession = false,
}: TurnRowProps) {
  const { l10n } = useLocalization();
  const { renderSlot } = useTavernShell();
  const hasActiveSession = sessionId !== undefined;
  const characterList = Object.values(characters);
  const singlePersona = characterList.length === 1 ? characterList[0] : undefined;

  return (
    <article className="mx-auto flex w-full max-w-4xl flex-col gap-3 px-4 py-3">
      {turn.turn === 0 && (
        <div className="flex items-center justify-center gap-2 text-xs text-fg-muted">
          <Badge variant="accent">
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'narrative-opening-badge')}</span>
          </Badge>
          {turn.openingTitle !== undefined && (
            <span className="font-medium text-fg-secondary">{turn.openingTitle}</span>
          )}
        </div>
      )}

      {turn.userText !== undefined && turn.userText.length > 0 && (
        <AIMessageBubble
          variant="user"
          header={
            <span className="font-medium text-fg-muted">
              {formatFluentMessage(l10n, 'narrative-role-player')}
            </span>
          }
        >
          <SafeMarkdown content={turn.userText} />
        </AIMessageBubble>
      )}

      {turn.reasoning.map((block) => (
        <AIReasoningCollapsible
          key={block.id}
          text={block.text}
          streaming={block.streaming}
          className="mx-auto"
        />
      ))}

      {turn.toolCalls.map((call) => (
        <MechanicRollCard key={call.callId} invocation={call} className="mx-auto" />
      ))}

      {turn.segments.map((segment) => {
        const bubbleAddon = hasActiveSession
          ? renderSlot('tavern.message.bubble.addon', { turn: turn.turn, segment })
          : null;

        if (segment.kind === 'narration') {
          // Pure natural Markdown mode (`drama-xml` inactive): render as a warm conversational
          // persona bubble instead of an italic TRPG narrator block.
          if (!dramaXmlEnabled) {
            const accentStyle: CompanionAccentStyle | undefined =
              singlePersona?.presentation.accentHue !== undefined
                ? { '--vt-actor-hue': String(singlePersona.presentation.accentHue) }
                : undefined;
            const companionAvatar =
              singlePersona !== undefined ? (
                <CharacterAvatarBadge
                  character={singlePersona}
                  alt={formatFluentMessage(l10n, 'narrative-avatar-alt', {
                    name: singlePersona.name,
                  })}
                />
              ) : undefined;
            const companionName =
              singlePersona?.name ?? formatFluentMessage(l10n, 'narrative-role-companion');

            return (
              <AIMessageBubble
                key={segment.id}
                variant="actor"
                data-natural-markdown-bubble="true"
                {...(companionAvatar !== undefined ? { avatar: companionAvatar } : {})}
                {...(accentStyle !== undefined ? { accentStyle } : {})}
                {...(bubbleAddon !== null ? { trailing: bubbleAddon } : {})}
                header={
                  <>
                    <span className="font-semibold text-actor-accent">{companionName}</span>
                    {!segment.closed && (
                      <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-actor-accent" />
                    )}
                  </>
                }
              >
                <SafeMarkdown content={segment.markdown} />
              </AIMessageBubble>
            );
          }

          return (
            <NarrationBar
              key={segment.id}
              segment={segment}
              {...(bubbleAddon !== null ? { trailing: bubbleAddon } : {})}
            />
          );
        }

        const character = characters[segment.characterId];
        const emotion = segment.attributes['emotion'];
        const avatarNode =
          character !== undefined ? (
            <CharacterAvatarBadge
              character={character}
              {...(emotion !== undefined ? { emotion } : {})}
              alt={formatFluentMessage(l10n, 'narrative-avatar-alt', { name: character.name })}
            />
          ) : undefined;

        return (
          <SpeechBubble
            key={segment.id}
            segment={segment}
            {...(character !== undefined ? { character } : {})}
            {...(avatarNode !== undefined ? { avatar: avatarNode } : {})}
            {...(bubbleAddon !== null ? { trailing: bubbleAddon } : {})}
          />
        );
      })}

      {turn.roomEntries.map((entry) => {
        const whisperBadge = renderWhisperBadge(entry.visibility, characters, (id, args) =>
          formatFluentMessage(l10n, id, args),
        );

        if (entry.speakerKind === 'player') {
          return (
            <AIMessageBubble
              key={`room-${entry.roomSeq}`}
              variant="user"
              header={
                <>
                  <span className="font-medium text-fg-muted">
                    {formatFluentMessage(l10n, 'narrative-role-player')}
                  </span>
                  {whisperBadge}
                </>
              }
            >
              <SafeMarkdown content={entry.markdown} />
            </AIMessageBubble>
          );
        }

        if (entry.speakerKind === 'narrator') {
          return (
            <NarrationBar
              key={`room-${entry.roomSeq}`}
              segment={{
                kind: 'narration',
                id: `room-${entry.roomSeq}`,
                markdown: entry.markdown,
                closed: true,
              }}
              {...(whisperBadge !== null ? { trailing: whisperBadge } : {})}
            />
          );
        }

        const character = characters[entry.speakerId];
        const avatarNode =
          character !== undefined ? (
            <CharacterAvatarBadge
              character={character}
              alt={formatFluentMessage(l10n, 'narrative-avatar-alt', { name: character.name })}
            />
          ) : undefined;

        return (
          <SpeechBubble
            key={`room-${entry.roomSeq}`}
            segment={{
              kind: 'speech',
              id: `room-${entry.roomSeq}`,
              characterId: entry.speakerId,
              attributes: {},
              markdown: entry.markdown,
              closed: true,
            }}
            {...(character !== undefined ? { character } : {})}
            {...(avatarNode !== undefined ? { avatar: avatarNode } : {})}
            {...(whisperBadge !== null ? { headerBadge: whisperBadge } : {})}
          />
        );
      })}

      {turn.status === 'streaming' &&
        turn.segments.length === 0 &&
        turn.roomEntries.length === 0 && (
          <div className="mx-auto text-xs text-fg-muted animate-pulse">
            {formatFluentMessage(l10n, 'narrative-status-streaming')}
          </div>
        )}

      {turn.status === 'aborted' && (
        <div className="mx-auto">
          <Badge variant="warning">{formatFluentMessage(l10n, 'narrative-status-aborted')}</Badge>
        </div>
      )}

      {turn.status === 'interrupted' && (
        <div className="mx-auto">
          <Badge variant="warning">
            {formatFluentMessage(l10n, 'narrative-status-interrupted')}
          </Badge>
        </div>
      )}

      {turn.status === 'error' && (
        <div className="mx-auto">
          <Badge variant="danger">
            {formatFluentMessage(l10n, 'narrative-status-error', {
              detail: turn.errorMessage ?? '',
            })}
          </Badge>
        </div>
      )}

      {hasActiveSession && (
        <div className="mx-auto w-full max-w-3xl">
          {renderSlot('tavern.message.inline', { turn: turn.turn })}
        </div>
      )}

      {turn.turn > 0 && hasActiveSession && (
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-fg-muted">
              {formatFluentMessage(l10n, 'narrative-turn-label', { turn: turn.turn })}
            </span>
            {branchStore !== undefined && (
              <BranchBar
                store={branchStore}
                sessionId={sessionId}
                turn={turn.turn}
                {...(turn.userText !== undefined ? { originalPrompt: turn.userText } : {})}
                disabled={isStreamingSession}
              />
            )}
          </div>
          <div className="flex items-center gap-1">
            {renderSlot('tavern.message.actions', { turn: turn.turn })}
          </div>
        </div>
      )}
    </article>
  );
}
