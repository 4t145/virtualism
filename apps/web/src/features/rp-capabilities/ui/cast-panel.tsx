import { useLocalization } from '@fluent/react';
import {
  assetUriSchema,
  type CastActorProfile,
  characterIdSchema,
  formatActorMention,
  formatWorkspaceAssetUri,
  readCastCapability,
  tryParseWorkspaceRelPath,
} from '@virtualism/shared';
import { AtSign, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ImageGenDialog } from '../../../entities/image-gen.ts';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { resolveCasAssetUrl } from '../../../shared/rpc-client.ts';
import type { StudioCapabilityPanelProps } from '../../../shared/studio-extensions.ts';
import { Badge, Button, Input } from '../../../shared/ui.ts';
import {
  removeCastActorFromConfig,
  setCastPlayerPersonaInConfig,
  upsertCastActorInConfig,
} from '../model/capability-config.ts';

interface ActorFormState {
  readonly id: string;
  readonly name: string;
  readonly aliases: string;
  readonly accentHue: string;
  readonly avatar: string;
}

const EMPTY_ACTOR_FORM: ActorFormState = {
  id: '',
  name: '',
  aliases: '',
  accentHue: '210',
  avatar: '',
};

/**
 * Pluggable `cast` secondary capability panel: manages cast actor presentation profiles
 * (avatars, aliases, accent hue) and optional `playerPersona`. Supports both live editing
 * and `readOnly` inspection modes cleanly.
 */
export function CastCapabilityPanel({
  layerId,
  projectId,
  config,
  readOnly = false,
  onChangeConfig,
  onReferenceInAiChat,
}: StudioCapabilityPanelProps) {
  const { l10n } = useLocalization();
  const [addingActor, setAddingActor] = useState(false);
  const [editingActorId, setEditingActorId] = useState<string | null>(null);
  const [actorForm, setActorForm] = useState<ActorFormState>(EMPTY_ACTOR_FORM);
  const [actorError, setActorError] = useState<string | null>(null);
  const [avatarGenOpen, setAvatarGenOpen] = useState(false);

  const castData = useMemo(() => readCastCapability({ cast: config }), [config]);
  const castActors = Object.values(castData.actors);
  const resolveAvatarInput = (
    raw: string,
  ): CastActorProfile['presentation']['avatar'] | undefined => {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      return undefined;
    }
    const directRes = assetUriSchema.safeParse(trimmed);
    if (directRes.success) {
      return directRes.data;
    }
    const stripped = trimmed.replace(/^(?:\.\.\/|\.\/)/, '');
    if (stripped.startsWith('assets/')) {
      const rel = tryParseWorkspaceRelPath(stripped);
      const ownerId = projectId ?? layerId;
      if (rel !== undefined && ownerId !== undefined) {
        const ownerScope = projectId !== undefined ? 'project' : 'module';
        return formatWorkspaceAssetUri(ownerScope, ownerId, rel);
      }
    }
    return undefined;
  };

  const parsedDraftAvatar = useMemo(
    () => resolveAvatarInput(actorForm.avatar),
    [actorForm.avatar, projectId, layerId],
  );

  const handleSaveActor = (): void => {
    setActorError(null);
    const idRes = characterIdSchema.safeParse(actorForm.id.trim());
    if (!idRes.success) {
      setActorError(formatFluentMessage(l10n, 'rp-cast-invalid-actor-id'));
      return;
    }
    const cleanName = actorForm.name.trim();
    if (cleanName.length === 0) {
      return;
    }

    const parsedHue = Number(actorForm.accentHue.trim());
    const validHue =
      actorForm.accentHue.trim().length > 0 &&
      Number.isFinite(parsedHue) &&
      parsedHue >= 0 &&
      parsedHue <= 360
        ? parsedHue
        : undefined;

    let validAvatar: CastActorProfile['presentation']['avatar'];
    const trimmedAvatar = actorForm.avatar.trim();
    if (trimmedAvatar.length > 0) {
      const resolvedAvatar = resolveAvatarInput(trimmedAvatar);
      if (resolvedAvatar === undefined) {
        setActorError(formatFluentMessage(l10n, 'rp-cast-invalid-avatar'));
        return;
      }
      validAvatar = resolvedAvatar;
    }

    const aliases = actorForm.aliases
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);

    const profile: CastActorProfile = {
      id: idRes.data,
      name: cleanName,
      ...(aliases.length > 0 ? { aliases } : {}),
      presentation: {
        ...(validAvatar !== undefined ? { avatar: validAvatar } : {}),
        ...(validHue !== undefined ? { accentHue: validHue } : {}),
      },
    };

    onChangeConfig(upsertCastActorInConfig(config, profile));
    setAddingActor(false);
    setEditingActorId(null);
    setActorForm(EMPTY_ACTOR_FORM);
  };

  const handleRemoveActor = (actorId: CastActorProfile['id']): void => {
    onChangeConfig(removeCastActorFromConfig(config, actorId));
  };

  const handleUpdatePlayerPersona = (nextName: string, nextDesc?: string): void => {
    onChangeConfig(
      setCastPlayerPersonaInConfig(
        config,
        nextName.trim().length > 0
          ? {
              name: nextName,
              ...(nextDesc !== undefined ? { description: nextDesc } : {}),
            }
          : undefined,
      ),
    );
  };

  if (readOnly) {
    return (
      <div data-capability-panel="cast" className="space-y-2 text-xs">
        {castActors.length === 0 && castData.playerPersona === undefined ? (
          <p className="text-[11px] text-fg-muted">
            {formatFluentMessage(l10n, 'rp-cast-actors-empty-readonly')}
          </p>
        ) : (
          <>
            {castActors.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {castActors.map((actor) => {
                  const actorMention = formatActorMention(actor.id, layerId);
                  return (
                    <div
                      key={actor.id}
                      data-cast-actor-row={actor.id}
                      className="inline-flex items-center gap-0.5 rounded-md border border-border-subtle bg-surface-panel pl-2 pr-0.5 py-0.5"
                    >
                      <span className="text-[11px] font-medium text-fg-primary">{actor.name}</span>
                      {onReferenceInAiChat !== undefined && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-5 w-5 text-fg-muted hover:text-accent-primary"
                          data-reference-mention={actorMention}
                          aria-label={formatFluentMessage(
                            l10n,
                            'common-action-reference-in-ai-aria',
                            { mention: actorMention },
                          )}
                          title={formatFluentMessage(l10n, 'common-action-reference-in-ai-aria', {
                            mention: actorMention,
                          })}
                          onClick={(event) => {
                            event.stopPropagation();
                            onReferenceInAiChat(actorMention);
                          }}
                        >
                          <AtSign className="h-3 w-3" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {castData.playerPersona !== undefined && (
              <div className="text-[11px] text-fg-secondary">
                {formatFluentMessage(l10n, 'rp-cast-player-persona-readonly', {
                  name: castData.playerPersona.name,
                })}
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div data-capability-panel="cast" className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <Button
          variant="secondary"
          size="sm"
          data-cast-add-actor-btn="true"
          onClick={() => {
            setEditingActorId(null);
            setActorForm(EMPTY_ACTOR_FORM);
            setActorError(null);
            setAddingActor(true);
          }}
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'rp-cast-add-actor-btn')}</span>
        </Button>
      </div>

      {(addingActor || editingActorId !== null) && (
        <div
          data-cast-actor-form="true"
          className="space-y-2 rounded-lg border border-accent-primary/40 bg-surface-panel p-3"
        >
          <div className="grid gap-2 sm:grid-cols-2">
            <Input
              value={actorForm.id}
              disabled={editingActorId !== null}
              onChange={(event) => setActorForm((prev) => ({ ...prev, id: event.target.value }))}
              placeholder={formatFluentAttribute(l10n, 'rp-cast-actor-id-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'rp-cast-actor-id-input', 'aria-label')}
              className="font-mono text-xs"
            />
            <Input
              value={actorForm.name}
              onChange={(event) => setActorForm((prev) => ({ ...prev, name: event.target.value }))}
              placeholder={formatFluentAttribute(l10n, 'rp-cast-actor-name-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'rp-cast-actor-name-input', 'aria-label')}
              className="text-xs"
            />
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <Input
              value={actorForm.aliases}
              onChange={(event) =>
                setActorForm((prev) => ({ ...prev, aliases: event.target.value }))
              }
              placeholder={formatFluentAttribute(
                l10n,
                'rp-cast-actor-aliases-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(l10n, 'rp-cast-actor-aliases-input', 'aria-label')}
              className="text-xs"
            />
            <Input
              type="number"
              min={0}
              max={360}
              value={actorForm.accentHue}
              onChange={(event) =>
                setActorForm((prev) => ({ ...prev, accentHue: event.target.value }))
              }
              placeholder={formatFluentAttribute(l10n, 'rp-cast-actor-hue-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'rp-cast-actor-hue-input', 'aria-label')}
              className="font-mono text-xs"
            />
          </div>

          <div className="flex items-center gap-2">
            {parsedDraftAvatar !== undefined && (
              <img
                src={resolveCasAssetUrl(parsedDraftAvatar)}
                data-cast-avatar-preview="true"
                alt={formatFluentMessage(l10n, 'rp-cast-avatar-preview-alt')}
                className="h-9 w-9 shrink-0 rounded-md border border-border-subtle bg-surface-canvas object-cover"
              />
            )}
            <Input
              value={actorForm.avatar}
              onChange={(event) =>
                setActorForm((prev) => ({ ...prev, avatar: event.target.value }))
              }
              placeholder={formatFluentAttribute(l10n, 'rp-cast-actor-avatar-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'rp-cast-actor-avatar-input', 'aria-label')}
              className="font-mono text-xs"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-cast-generate-avatar-btn="true"
              className="h-9 shrink-0 whitespace-nowrap"
              onClick={() => setAvatarGenOpen(true)}
            >
              <Sparkles className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'rp-cast-generate-avatar-btn')}</span>
            </Button>
          </div>

          {actorError !== null && <Badge variant="danger">{actorError}</Badge>}

          <div className="flex justify-end gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setAddingActor(false);
                setEditingActorId(null);
                setActorError(null);
              }}
            >
              {formatFluentMessage(l10n, 'common-action-cancel')}
            </Button>
            <Button
              variant="default"
              size="sm"
              disabled={actorForm.id.trim().length === 0 || actorForm.name.trim().length === 0}
              onClick={handleSaveActor}
            >
              {formatFluentMessage(l10n, 'common-action-save')}
            </Button>
          </div>
        </div>
      )}

      {castActors.length === 0 && !addingActor ? (
        <p className="rounded-lg border border-dashed border-border-subtle bg-surface-panel/50 px-3 py-2.5 text-[11px] text-fg-muted">
          {formatFluentMessage(l10n, 'rp-cast-actors-empty')}
        </p>
      ) : (
        <ul className="space-y-1.5">
          {castActors.map((actor) => (
            <li
              key={actor.id}
              data-cast-actor-row={actor.id}
              className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-panel px-3 py-2"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                {actor.presentation.avatar !== undefined && (
                  <img
                    src={resolveCasAssetUrl(actor.presentation.avatar)}
                    alt={formatFluentMessage(l10n, 'rp-cast-avatar-preview-alt')}
                    className="h-8 w-8 shrink-0 rounded-md border border-border-subtle bg-surface-canvas object-cover"
                    loading="lazy"
                  />
                )}
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-fg-primary">{actor.name}</span>
                    <Badge variant="muted" className="font-mono text-[10px]">
                      {actor.id}
                    </Badge>
                    {actor.presentation.accentHue !== undefined && (
                      <Badge variant="muted" className="font-mono text-[10px]">
                        {formatFluentMessage(l10n, 'rp-cast-hue-badge', {
                          hue: actor.presentation.accentHue,
                        })}
                      </Badge>
                    )}
                  </div>
                  {actor.aliases !== undefined && actor.aliases.length > 0 && (
                    <div className="text-[10px] text-fg-muted">{actor.aliases.join(' · ')}</div>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-0.5">
                {onReferenceInAiChat !== undefined && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 text-fg-muted hover:text-accent-primary"
                    data-reference-mention={formatActorMention(actor.id, layerId)}
                    aria-label={formatFluentMessage(l10n, 'common-action-reference-in-ai-aria', {
                      mention: formatActorMention(actor.id, layerId),
                    })}
                    title={formatFluentMessage(l10n, 'common-action-reference-in-ai-aria', {
                      mention: formatActorMention(actor.id, layerId),
                    })}
                    onClick={(event) => {
                      event.stopPropagation();
                      onReferenceInAiChat(formatActorMention(actor.id, layerId));
                    }}
                  >
                    <AtSign className="h-3 w-3" aria-hidden="true" />
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  aria-label={formatFluentMessage(l10n, 'common-action-edit')}
                  onClick={() => {
                    setAddingActor(false);
                    setEditingActorId(actor.id);
                    setActorError(null);
                    setActorForm({
                      id: actor.id,
                      name: actor.name,
                      aliases: (actor.aliases ?? []).join(', '),
                      accentHue:
                        actor.presentation.accentHue !== undefined
                          ? String(actor.presentation.accentHue)
                          : '',
                      avatar: actor.presentation.avatar ?? '',
                    });
                  }}
                >
                  <Pencil className="h-3 w-3" aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  aria-label={formatFluentMessage(l10n, 'common-action-remove')}
                  onClick={() => handleRemoveActor(actor.id)}
                >
                  <Trash2 className="h-3 w-3 text-status-danger" aria-hidden="true" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-1.5 rounded-lg border border-border-subtle bg-surface-panel p-2.5">
        <div className="font-medium text-fg-secondary">
          {formatFluentMessage(l10n, 'rp-cast-player-persona-heading')}
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <Input
            value={castData.playerPersona?.name ?? ''}
            onChange={(event) =>
              handleUpdatePlayerPersona(event.target.value, castData.playerPersona?.description)
            }
            placeholder={formatFluentAttribute(l10n, 'rp-cast-player-name-input', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'rp-cast-player-name-input', 'aria-label')}
            className="h-8 text-xs"
          />
          <Input
            value={castData.playerPersona?.description ?? ''}
            onChange={(event) => {
              const nextName = castData.playerPersona?.name ?? '';
              if (nextName.trim().length === 0) {
                return;
              }
              handleUpdatePlayerPersona(nextName, event.target.value);
            }}
            disabled={(castData.playerPersona?.name ?? '').trim().length === 0}
            placeholder={formatFluentAttribute(l10n, 'rp-cast-player-desc-input', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'rp-cast-player-desc-input', 'aria-label')}
            className="h-8 text-xs"
          />
        </div>
      </div>
      {avatarGenOpen && (
        <ImageGenDialog
          open={avatarGenOpen}
          onOpenChange={setAvatarGenOpen}
          initialAspectRatio="3:4"
          initialPrompt={actorForm.name}
          {...(actorForm.name.trim().length > 0 || actorForm.id.trim().length > 0
            ? { initialLabel: actorForm.name.trim() || actorForm.id.trim() }
            : {})}
          defaultTags={['avatar']}
          {...(projectId !== undefined
            ? { projectId }
            : layerId !== undefined
              ? { projectId: layerId }
              : {})}
          onGenerated={(output) => {
            setActorForm((prev) => ({ ...prev, avatar: output.asset.uri }));
            setActorError(null);
          }}
        />
      )}
    </div>
  );
}
