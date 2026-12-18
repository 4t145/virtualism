import { useLocalization } from '@fluent/react';
import type { CharacterDef, RoomVisibility, SessionId } from '@virtualism/shared';
import { AlertTriangle, EyeOff, Sparkles } from 'lucide-react';
import { type CSSProperties, useCallback, useMemo, useState } from 'react';
import { CharacterAvatarBadge } from '../../../entities/character-card.ts';
import { MechanicRollCard } from '../../../entities/mechanic-roll.ts';
import {
  NarrationBar,
  type NarrativeTurn,
  SpeechBubble,
} from '../../../entities/narrative-turn.ts';
import { BranchBar, type BranchNavigationStore } from '../../../features/branch-navigation.ts';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import type {
  RegenerateStoryImageInput,
  StoryGeneratedImageEntry,
} from '../../../shared/story-ui.ts';
import {
  AIMessageBubble,
  AIReasoningCollapsible,
  Badge,
  SafeMarkdown,
  useTavernShell,
} from '../../../shared/ui.ts';
import { extractEmbeddedCasImageUris } from '../model/story-images.ts';
import { partitionNarrativeToolCalls } from '../model/tool-call-groups.ts';
import { NarrativeToolCallGroup } from './narrative-tool-call-group.tsx';
import {
  StoryGeneratedImageCard,
  StorySegmentMarkdown,
} from './story-generated-image-controls.tsx';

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
  readonly generatedImages?: Readonly<Record<string, StoryGeneratedImageEntry>>;
  readonly onRegenerateImage?: (
    input: Readonly<RegenerateStoryImageInput>,
  ) => Promise<StoryGeneratedImageEntry | undefined>;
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
  generatedImages,
  onRegenerateImage,
}: TurnRowProps) {
  const { l10n } = useLocalization();
  const { renderSlot } = useTavernShell();
  const [expandedToolGroupIds, setExpandedToolGroupIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const toggleToolGroupExpanded = useCallback((groupId: string): void => {
    setExpandedToolGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      return next;
    });
  }, []);
  const hasActiveSession = sessionId !== undefined;
  const characterList = Object.values(characters);
  const singlePersona = characterList.length === 1 ? characterList[0] : undefined;

  const effectiveGeneratedImages = useMemo<
    Readonly<Record<string, StoryGeneratedImageEntry>>
  >(() => {
    if (turn.generatedImages === undefined || turn.generatedImages.length === 0) {
      return generatedImages ?? {};
    }
    const merged: Record<string, StoryGeneratedImageEntry> = { ...(generatedImages ?? {}) };
    for (const entry of turn.generatedImages) {
      merged[entry.rootUri] = entry;
      merged[entry.uri] = entry;
    }
    return merged;
  }, [generatedImages, turn.generatedImages]);

  const unembeddedGeneratedImages = useMemo<readonly StoryGeneratedImageEntry[]>(() => {
    if (
      onRegenerateImage === undefined ||
      turn.generatedImages === undefined ||
      turn.generatedImages.length === 0
    ) {
      return [];
    }
    const embeddedUris = new Set<string>();
    for (const segment of turn.segments) {
      for (const uri of extractEmbeddedCasImageUris(segment.markdown)) {
        embeddedUris.add(uri);
      }
    }
    for (const entry of turn.roomEntries) {
      for (const uri of extractEmbeddedCasImageUris(entry.markdown)) {
        embeddedUris.add(uri);
      }
    }
    return turn.generatedImages.filter(
      (entry) => !embeddedUris.has(entry.uri) && !embeddedUris.has(entry.rootUri),
    );
  }, [onRegenerateImage, turn.generatedImages, turn.segments, turn.roomEntries]);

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

      {partitionNarrativeToolCalls(turn.turn, turn.toolCalls).map((segment) =>
        segment.kind === 'standalone' ? (
          <MechanicRollCard
            key={segment.call.callId}
            invocation={segment.call}
            className="mx-auto"
          />
        ) : (
          <NarrativeToolCallGroup
            key={segment.groupId}
            group={segment}
            expanded={expandedToolGroupIds.has(segment.groupId)}
            onToggle={toggleToolGroupExpanded}
          />
        ),
      )}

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
                <StorySegmentMarkdown
                  content={segment.markdown}
                  turn={turn.turn}
                  generatedImages={effectiveGeneratedImages}
                  {...(onRegenerateImage !== undefined ? { onRegenerateImage } : {})}
                />
              </AIMessageBubble>
            );
          }

          return (
            <NarrationBar
              key={segment.id}
              segment={segment}
              {...(bubbleAddon !== null ? { trailing: bubbleAddon } : {})}
            >
              <StorySegmentMarkdown
                content={segment.markdown}
                turn={turn.turn}
                generatedImages={effectiveGeneratedImages}
                {...(onRegenerateImage !== undefined ? { onRegenerateImage } : {})}
                className="italic"
              />
            </NarrationBar>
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
          >
            <StorySegmentMarkdown
              content={segment.markdown}
              turn={turn.turn}
              generatedImages={effectiveGeneratedImages}
              {...(onRegenerateImage !== undefined ? { onRegenerateImage } : {})}
            />
          </SpeechBubble>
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
            >
              <StorySegmentMarkdown
                content={entry.markdown}
                turn={turn.turn}
                generatedImages={effectiveGeneratedImages}
                {...(onRegenerateImage !== undefined ? { onRegenerateImage } : {})}
                className="italic"
              />
            </NarrationBar>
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
          >
            <StorySegmentMarkdown
              content={entry.markdown}
              turn={turn.turn}
              generatedImages={effectiveGeneratedImages}
              {...(onRegenerateImage !== undefined ? { onRegenerateImage } : {})}
            />
          </SpeechBubble>
        );
      })}

      {onRegenerateImage !== undefined && unembeddedGeneratedImages.length > 0 && (
        <div className="mx-auto w-full max-w-3xl space-y-2">
          {unembeddedGeneratedImages.map((entry) => (
            <StoryGeneratedImageCard
              key={entry.rootUri}
              uri={entry.uri}
              turn={turn.turn}
              entry={entry}
              onRegenerateImage={onRegenerateImage}
            />
          ))}
        </div>
      )}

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

      {turn.truncationNotice === 'max-tokens-partial' && (
        <div
          role="status"
          data-turn-truncation-notice="max-tokens-partial"
          className="mx-auto flex w-full max-w-3xl items-start gap-2 rounded-lg border border-status-warning/40 bg-status-warning/10 px-3 py-2 text-xs text-status-warning"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <div className="space-y-0.5">
            <div className="font-medium">
              {formatFluentMessage(l10n, 'narrative-truncation-partial-title')}
            </div>
            <p className="leading-relaxed text-fg-secondary">
              {formatFluentMessage(l10n, 'narrative-truncation-partial-desc')}
            </p>
          </div>
        </div>
      )}

      {turn.truncationNotice === 'max-tokens-empty' && (
        <div
          role="alert"
          data-turn-truncation-notice="max-tokens-empty"
          className="mx-auto flex w-full max-w-3xl items-start gap-2 rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2.5 text-xs text-status-danger"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <div className="font-semibold">
              {formatFluentMessage(l10n, 'narrative-truncation-empty-title')}
            </div>
            <p className="leading-relaxed text-fg-secondary">
              {formatFluentMessage(l10n, 'narrative-truncation-empty-desc')}
            </p>
          </div>
        </div>
      )}

      {turn.status === 'error' && turn.truncationNotice !== 'max-tokens-empty' && (
        <div className="mx-auto">
          <Badge variant="danger">
            {turn.errorMessage !== undefined && turn.errorMessage.trim().length > 0
              ? formatFluentMessage(l10n, 'narrative-status-error', {
                  detail: turn.errorMessage,
                })
              : formatFluentMessage(l10n, 'narrative-status-error-unknown')}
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
