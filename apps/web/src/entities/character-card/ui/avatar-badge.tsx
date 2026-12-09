import type { CharacterDef } from '@virtualism/shared';
import type { CSSProperties } from 'react';
import { resolveCasAssetUrl } from '../../../shared/rpc-client.ts';
import { cn } from '../../../shared/ui.ts';

interface AvatarAccentStyle extends CSSProperties {
  readonly '--vt-actor-hue'?: string;
}

export type AvatarActorLike = Pick<CharacterDef, 'name' | 'presentation'>;

export interface CharacterAvatarBadgeProps {
  readonly character: AvatarActorLike;
  readonly emotion?: string;
  readonly alt: string;
  readonly size?: 'sm' | 'md' | 'lg';
  readonly className?: string;
}

export function resolveCharacterSpriteUrl(
  character: AvatarActorLike,
  emotion?: string,
): string | undefined {
  const spriteUri =
    emotion !== undefined && character.presentation.sprites !== undefined
      ? character.presentation.sprites[emotion]
      : undefined;
  const target = spriteUri ?? character.presentation.avatar;
  if (target === undefined) {
    return undefined;
  }
  try {
    return resolveCasAssetUrl(target);
  } catch {
    return undefined;
  }
}

export function CharacterAvatarBadge({
  character,
  emotion,
  alt,
  size = 'md',
  className,
}: CharacterAvatarBadgeProps) {
  const src = resolveCharacterSpriteUrl(character, emotion);
  const initial = character.name.trim().slice(0, 1).toUpperCase() || '?';
  const style: AvatarAccentStyle | undefined =
    character.presentation.accentHue !== undefined
      ? { '--vt-actor-hue': String(character.presentation.accentHue) }
      : undefined;

  const sizeClass =
    size === 'sm' ? 'h-8 w-8 text-xs' : size === 'lg' ? 'h-12 w-12 text-base' : 'h-10 w-10 text-sm';

  return (
    <div
      style={style}
      className={cn(
        'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-actor-accent bg-surface-elevated font-semibold text-fg-primary shadow-xs',
        sizeClass,
        className,
      )}
    >
      {src !== undefined ? (
        <img src={src} alt={alt} className="h-full w-full object-cover" loading="lazy" />
      ) : (
        <span>{initial}</span>
      )}
    </div>
  );
}
