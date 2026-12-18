import { useLocalization } from '@fluent/react';
import type { CharacterDef, NarrativeSegment } from '@virtualism/shared';
import type { CSSProperties, ReactNode } from 'react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import { resolveCasAssetUrl } from '../../../shared/rpc-client.ts';
import { AIMessageBubble, Badge, SafeMarkdown } from '../../../shared/ui.ts';

export type SpeechNarrativeSegment = Extract<NarrativeSegment, { readonly kind: 'speech' }>;

/**
 * Strongly typed CSS custom property carrier for character hue accents.
 * Only passes numeric hue degrees; OKLCH lightness/chroma curves live strictly
 * inside `app/styles/themes/*.css`.
 */
export interface ActorAccentStyle extends CSSProperties {
  readonly '--vt-actor-hue'?: string;
}

export interface SpeechBubbleProps {
  readonly segment: SpeechNarrativeSegment;
  readonly character?: CharacterDef;
  readonly avatar?: ReactNode;
  readonly headerBadge?: ReactNode;
  readonly trailing?: ReactNode;
  readonly children?: ReactNode;
  readonly className?: string;
}

function resolvePortraitUrl(
  character: CharacterDef | undefined,
  emotion: string | undefined,
): string | undefined {
  if (character === undefined) {
    return undefined;
  }
  const spriteUri =
    emotion !== undefined && character.presentation.sprites !== undefined
      ? character.presentation.sprites[emotion]
      : undefined;
  const targetUri = spriteUri ?? character.presentation.avatar;
  if (targetUri === undefined) {
    return undefined;
  }
  try {
    return resolveCasAssetUrl(targetUri);
  } catch {
    return undefined;
  }
}

export function SpeechBubble({
  segment,
  character,
  avatar,
  headerBadge,
  trailing,
  children,
  className,
}: SpeechBubbleProps) {
  const { l10n } = useLocalization();
  const displayName =
    character?.name ??
    (segment.characterId === 'unknown'
      ? formatFluentMessage(l10n, 'narrative-role-unknown')
      : segment.characterId);

  const emotion = segment.attributes['emotion'];
  const tone = segment.attributes['tone'];
  const portraitUrl = resolvePortraitUrl(character, emotion);

  const accentStyle: ActorAccentStyle | undefined =
    character?.presentation.accentHue !== undefined
      ? { '--vt-actor-hue': String(character.presentation.accentHue) }
      : undefined;

  const fallbackInitial = displayName.trim().slice(0, 1).toUpperCase() || '?';

  const resolvedAvatar = avatar ?? (
    <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-full border-2 border-actor-accent bg-surface-elevated text-sm font-semibold text-fg-primary shadow-xs">
      {portraitUrl !== undefined ? (
        <img
          src={portraitUrl}
          alt={formatFluentMessage(l10n, 'narrative-avatar-alt', { name: displayName })}
          className="h-full w-full object-cover"
          loading="lazy"
        />
      ) : (
        <span>{fallbackInitial}</span>
      )}
    </div>
  );

  return (
    <AIMessageBubble
      variant="actor"
      avatar={resolvedAvatar}
      {...(accentStyle !== undefined ? { accentStyle } : {})}
      {...(trailing !== undefined ? { trailing } : {})}
      {...(className !== undefined ? { className } : {})}
      header={
        <>
          <span className="font-semibold text-actor-accent">{displayName}</span>
          {emotion !== undefined && emotion.length > 0 && <Badge variant="muted">{emotion}</Badge>}
          {tone !== undefined && tone.length > 0 && <Badge variant="muted">{tone}</Badge>}
          {headerBadge}
          {!segment.closed && (
            <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-actor-accent" />
          )}
        </>
      }
    >
      {children ?? <SafeMarkdown content={segment.markdown} />}
    </AIMessageBubble>
  );
}
